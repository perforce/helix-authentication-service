//
// Copyright 2023 Perforce Software
//
import * as fs from 'node:fs'
import express from 'express'
import passport from 'passport'
import { MultiSamlStrategy, Strategy as SamlStrategy } from '@node-saml/passport-saml'
import samlp from 'samlp'
import container from 'helix-auth-svc/lib/container.js'
import { isSampleKeyPem } from 'helix-auth-svc/lib/common/domain/usecases/FindDevelopmentCerts.js'
import * as server from 'helix-auth-svc/lib/server.js'

const logger = container.resolve('logger')
const settings = container.resolve('settingsRepository')
// redisConnector is registered as an async factory since resolving a Redis
// Sentinel configuration is inherently asynchronous (HAS-706). Used here to
// back node-saml's InResponseTo cache so a SAML Response landing on a
// different instance than the one that issued the AuthnRequest can still be
// validated -- mirroring the recovery-record pattern added for OIDC in
// HAS-707 (HAS-708).
const redisConnector = await container.resolve('redisConnector')

// Shown to clients of the IdP routes when the IdP cannot be used, without
// saying why, so that it does not help anyone looking for vulnerable services.
const IDP_UNAVAILABLE = 'SAML IdP is not available; check the service logs'

// Options for acting as a SAML identity provider. Throws if the signing
// certificate or key is one of the samples shipped with P4AS: their private
// keys are public, so anyone could sign an assertion that the service would
// accept, or that a service provider trusting it would accept (HAS-754).
function loadIdpOptions() {
  const serviceURI = server.getServiceURI(settings)
  const cert = readPublicKey()
  const key = readPrivateKey()
  if (isSampleKeyPem(cert, { leafOnly: true }) || isSampleKeyPem(key)) {
    throw new Error('the SAML IdP certificate or key is a sample shipped with P4AS, ' +
      'whose private key is public; set SAML_CERT_FILE and SAML_KEY_FILE to a ' +
      'certificate and key of your own (bin/certgen.js can create them)')
  }
  return {
    cert,
    idpCert: cert,
    key,
    issuer: 'urn:auth-service:idp',
    callbackUrl: serviceURI + '/saml/sso',
    redirectEndpointPath: '/saml/login',
    postEndpointPath: '/saml/login',
    logoutEndpointPaths: {
      redirect: '/saml/logout'
    }
  }
}

// Map from request id -> providerId, set at /login/:id. Needed to recover
// which SAML provider's configuration to use when validating the /sso
// response for a given request, since req.session.provider is unsafe under
// concurrent logins to different providers sharing one browser session --
// the same collision this ticket addresses for the request id itself
// (HAS-703). Entries are bounded by CACHE_TTL below rather than removed
// explicitly, mirroring the backstop used for OIDC's strategy registrations.
const pendingProviders = new Map()
const pendingProviderTimers = new Map()

function schedulePendingProviderCleanup(requestId) {
  // Clear any earlier timer for this id before scheduling a new one --
  // otherwise a stale timer from a first /login/:id hit (e.g. a browser
  // refresh reusing the same id) can delete an entry a second, more recent
  // hit just set, reopening the same provider-mixup race this map exists to
  // close (HAS-703).
  const existing = pendingProviderTimers.get(requestId)
  if (existing) {
    clearTimeout(existing)
  }
  const cacheTtl = settings.getInt('CACHE_TTL') * 1000
  const timer = setTimeout(() => {
    pendingProviders.delete(requestId)
    pendingProviderTimers.delete(requestId)
  }, cacheTtl)
  timer.unref()
  pendingProviderTimers.set(requestId, timer)
}

async function loadSamlOptions(req, requestId) {
  const serviceURI = server.getServiceURI(settings)
  const certificate = readPrivateKey()
  // Changing these defaults, especially the issuer, is risky as there are
  // existing installations that might suddenly break when the service is
  // upgraded. Additionally, these values are documented in the admin guide.
  const defaults = {
    callbackUrl: serviceURI + '/saml/sso',
    logoutCallbackUrl: serviceURI + '/saml/slo',
    issuer: 'https://has.example.com',
    decryptionPvk: certificate,
    privateKey: certificate,
    signatureAlgorithm: 'sha256',
    identifierFormat: 'urn:oasis:names:tc:SAML:1.1:nameid-format:unspecified'
  }
  const providerId = req.query.providerId || pendingProviders.get(requestId) || req.session.provider || null
  logger.debug('saml: providerId %s', providerId)
  const getSamlConfiguration = container.resolve('getSamlConfiguration')
  const configured = await getSamlConfiguration(providerId)
  return Object.assign({}, defaults, configured)
}

// A node-saml CacheProvider (saveAsync/getAsync/removeAsync) backed by the
// same Redis-backed connector used elsewhere, rather than node-saml's default
// InMemoryCacheProvider, which its own doc comment says is NOT sufficient for
// multiple server instances/load-balanced scenarios -- an AuthnRequest issued
// by one instance would never validate on another (HAS-708).
//
// Errors from the cache provider are faults on our side (for example, Redis is
// unreachable), not a rejected IdP response, so they are marked as such for
// the /sso error handling below (HAS-751).
function samlCacheKey(key) {
  return 'saml-' + key
}

async function samlCacheSave(key, value) {
  const cacheKey = samlCacheKey(key)
  redisConnector.set(cacheKey, value)
  const client = redisConnector.client()
  // DummyRedisConnector (no REDIS_URL/SENTINEL_CONFIG configured) exposes a
  // plain Map with no TTL support; harmless to skip there since it is only
  // ever a same-process store in that single-instance case.
  if (typeof client.pExpire === 'function') {
    client.pExpire(cacheKey, settings.getInt('CACHE_TTL') * 1000)
  }
  return { createdAt: Date.now(), value }
}

async function samlCacheGet(key) {
  const reply = await redisConnector.get(samlCacheKey(key))
  return reply === undefined ? null : reply
}

async function samlCacheRemove(key) {
  if (key === null || key === undefined) {
    return null
  }
  const reply = await redisConnector.take(samlCacheKey(key))
  return reply === undefined || reply === null ? null : key
}

const samlCacheProvider = {
  saveAsync: (key, value) => samlCacheSave(key, value).catch((err) => { throw serverFault(err) }),
  getAsync: (key) => samlCacheGet(key).catch((err) => { throw serverFault(err) }),
  removeAsync: (key) => samlCacheRemove(key).catch((err) => { throw serverFault(err) })
}

// passport-saml reports every problem through this.error(), whether the IdP
// response was rejected (bad signature, InResponseTo, audience, expiry, and
// so on) or something failed on our side. A rejected response is an ordinary
// login failure, so /sso sends it to the login-failed page, while our own
// faults are marked here and still reach the error handler as a 500
// (HAS-751).
const serverFaults = new WeakSet()

function serverFault(err) {
  if (err instanceof Object) {
    serverFaults.add(err)
  }
  return err
}

// Build the callback to pass as `next` to passport.authenticate(), sending a
// rejected SAML message to onRejected and anything else (success, or a fault
// on our side) on to the next handler.
function handleRejection(next, onRejected) {
  return (err) => {
    if (err && !serverFaults.has(err)) {
      onRejected(err)
    } else {
      next(err)
    }
  }
}

// Builds the SAML options for a login attempt, applying the per-request
// forceAuthn override (from the `?forceAuthn=1` REST API parameter, via the
// Request entity) on top of whatever loadSamlOptions() resolved from the
// provider's own configuration. Extracted as its own async function (rather
// than inline in getSamlOptions below) both for direct unit testing and to
// make the await here impossible to accidentally drop again -- the original
// bug (HAS-709) was exactly this: calling the async loadSamlOptions()
// without awaiting it, then setting .forceAuthn on the resulting Promise
// object instead of the actual resolved options, silently discarding it.
async function resolveForceAuthnOptions(req, requestId) {
  const options = await loadSamlOptions(req, requestId)
  const findRequest = container.resolve('findRequest')
  const request = await findRequest(requestId)
  const forceAuthn = (request && request.forceAuthn) || false
  if (forceAuthn) {
    // request parameter forceAuthn overrides the provider property
    logger.debug('saml: forcing authentication with forceAuthn')
    options.forceAuthn = forceAuthn
  }
  return options
}

// Use multi-strategy to enable us to dynamically configure the SAML options.
const strategy = new MultiSamlStrategy(
  {
    // 'ifPresent' rather than 'always': every AuthnRequest this service
    // itself issues (the normal /login/:id flow) gets an InResponseTo
    // validated against samlCacheProvider above, but 'always' would also
    // reject legitimate IdP-initiated SSO (no preceding AuthnRequest, hence
    // no InResponseTo at all), which some existing deployments may rely on
    // (HAS-708).
    validateInResponseTo: 'ifPresent',
    cacheProvider: samlCacheProvider,
    getSamlOptions: (req, done) => {
      // Correlate via the SAML RelayState (set to our request id on the way
      // out at /login/:id, echoed back by the IdP in req.body.RelayState on
      // the /sso callback) rather than the shared browser session, which a
      // second concurrent login would have overwritten by now (HAS-703).
      // Falls back to the session value for the PROMPT_FOR_AUTHORIZATION
      // POST /authorize round trip, a narrower, separate collision window
      // not addressed here.
      const requestId = req.query.RelayState || (req.body && req.body.RelayState) || req.session.requestId || 'none'
      resolveForceAuthnOptions(req, requestId).then((options) => {
        if (settings.has('DEBUG_SAML')) {
          logger.debug('saml: passport SAML configuration: %o', scrubConfiguration(options))
        }
        if (options.entryPoint === null || options.entryPoint === undefined) {
          logger.error('saml: IdP configuration missing entryPoint (SSO URL)')
          logger.error('saml: either set SAML_IDP_SSO_URL in the .env file,')
          logger.error('saml: or ensure the metadata contains SingleSignOnService,')
          logger.error('saml: or ensure signonUrl is defined in AUTH_PROVIDERS')
        }
        return done(null, options)
      }).catch((err) => {
        return done(serverFault(err))
      })
    }
  }, (profile, done) => {
    let user
    try {
      user = extractProfile(profile)
    } catch (err) {
      return done(serverFault(err))
    }
    return done(null, user)
  }
)

const router = express.Router()
router.use(passport.initialize())
router.use(passport.session())
passport.serializeUser((user, done) => done(null, user))
passport.deserializeUser((obj, done) => done(null, obj))
passport.use(strategy)

function ensureStrategy(req, res, next) {
  logger.debug('saml: requestId: %s', req.session.requestId)
  // Because passport-saml allows for a dynamically configured strategy
  // instance, we only need to check that it should work given there are
  // settings in place to enable SAML support.
  const getAuthProviders = container.resolve('getAuthProviders')
  getAuthProviders().then((providers) => {
    if (providers && providers.some((e) => e.protocol === 'saml')) {
      next()
    } else {
      res.render('no_strategy')
    }
  }).catch(next)
}

router.get('/metadata', (req, res) => {
  // Craft the service provider metadata with sensible defaults, without regards
  // to the identity provider, allowing for an identity provider to populate its
  // application configuration based on the service settings.
  try {
    const publicCert = readPublicKey()
    const privateKey = readPrivateKey()
    const serviceURI = server.getServiceURI(settings)
    const issuer = settings.get('SAML_SP_ENTITY_ID')
    const audience = settings.get('SAML_SP_AUDIENCE')
    const signatureAlgorithm = settings.get('SP_KEY_ALGO')
    // Changing these defaults, especially the issuer, is risky as there are
    // existing installations that might suddenly break when the service is
    // upgraded. Additionally, these values are documented in the admin guide.
    const options = {
      callbackUrl: serviceURI + '/saml/sso',
      logoutCallbackUrl: serviceURI + '/saml/slo',
      issuer,
      audience,
      decryptionPvk: privateKey,
      privateKey,
      signatureAlgorithm,
      // Satisfy node-saml by including the 'cert' of the IdP, even though it is
      // the cert for the service, which won't matter for this function.
      idpCert: publicCert
    }
    const strategy = new SamlStrategy(options, (profile, done) => done(null, profile))
    const metadataXml = strategy.generateServiceProviderMetadata(publicCert, publicCert)
    res.header('Content-Type', 'text/xml').send(metadataXml)
  } catch (err) {
    logger.error('SAML metadata generation error: %o', err)
    res.render('error', {
      message: 'SAML metadata generation error: ' + err.message,
      details: 'Check the service logs for details.'
    })
  }
})

// The service acts as a SAML identity provider (for Swarm, or for the 1-step
// login flow of the extension) only once at least one service provider is
// configured in IDP_CONFIG; until then the IdP routes do not exist (HAS-754).
async function requireIdpConfigured(req, res, next) {
  try {
    const getIdPConfiguration = container.resolve('getIdPConfiguration')
    const idpConfig = await getIdPConfiguration()
    if (Object.keys(idpConfig).length === 0) {
      res.sendStatus(404)
    } else {
      next()
    }
  } catch (err) {
    next(err)
  }
}

// Build the metadata on each request, rather than when this module loads, so
// that a sample key is refused here as it is everywhere else (HAS-754).
router.get('/idp/metadata', requireIdpConfigured, (req, res, next) => {
  let options
  try {
    options = loadIdpOptions()
  } catch (err) {
    logger.error('saml: cannot serve IdP metadata: %s', err.message)
    res.status(500).send(IDP_UNAVAILABLE)
    return
  }
  samlp.metadata(options)(req, res, next)
})

function ensureAuthorized(req, res, next) {
  if (settings.has('PROMPT_FOR_AUTHORIZATION')) {
    const authorizeUrl = `/saml/authorize?rid=${req.session.requestId}`
    res.render('authorize', { authorizeUrl })
  } else {
    next()
  }
}

// Arms (or re-arms) the pendingProviders cleanup timer for a request id right
// before the actual outbound AuthnRequest fires, rather than back at
// /login/:id time -- otherwise, with PROMPT_FOR_AUTHORIZATION enabled, a
// human-paced consent-page delay could count against the same CACHE_TTL
// budget and let the entry expire before getSamlOptions ever reads it
// (HAS-703).
function armProviderCleanup(req, res, next) {
  const requestId = req.params.id || req.session.requestId
  if (requestId && pendingProviders.has(requestId)) {
    schedulePendingProviderCleanup(requestId)
  }
  next()
}

router.post('/authorize', (req, res, next) => {
  if (req.query.rid === req.session.requestId) {
    next()
  } else {
    res.render('error', {
      message: 'Authorization Failed',
      details: 'The request to approve a login has failed.'
    })
  }
}, armProviderCleanup, passport.authenticate('saml', {
  keepSessionInfo: true,
  failureRedirect: '/saml/login_failed'
}))

router.get('/login/:id', (req, res, next) => {
  // Carry the request id through the outbound SAML AuthnRequest's RelayState
  // so the IdP echoes it back on /sso, giving each concurrent login its own
  // correlation value independent of the shared browser session (HAS-703).
  // passport-saml reads the RelayState from req.query, but in Express 5
  // req.query is a getter that parses the URL again on every access, so
  // assigning to it is silently lost. Shadow the getter with a plain object
  // that includes the RelayState instead.
  Object.defineProperty(req, 'query', {
    value: { ...req.query, RelayState: req.params.id },
    writable: true,
    configurable: true,
    enumerable: true
  })
  // retained only for the optional PROMPT_FOR_AUTHORIZATION consent-page
  // round trip, a narrower, separate collision window not addressed here
  req.session.requestId = req.params.id
  req.session.showProfileData = req.query.test ? true : false
  // helpful for debugging secure cookie issues when running behind a proxy
  // c.f. http://expressjs.com/en/guide/behind-proxies.html
  if (settings.has('DEBUG_PROXY')) {
    logger.debug('saml: login request headers: %o', req.headers)
    logger.debug('saml: login request protocol: %s', req.protocol)
    logger.debug('saml: login request remote address: %s', req.socket.remoteAddress)
  }
  if (req.query.providerId) {
    // retained for the same narrow PROMPT_FOR_AUTHORIZATION path noted above
    req.session.provider = req.query.providerId
    // request-scoped correlation for the /sso response validation, safe
    // under concurrent logins to different providers (HAS-703). Cleanup is
    // armed later, right before the outbound request actually fires -- see
    // armProviderCleanup.
    pendingProviders.set(req.params.id, req.query.providerId)
  }
  next()
}, ensureStrategy, ensureAuthorized, armProviderCleanup, passport.authenticate('saml', {
  keepSessionInfo: true,
  failureRedirect: '/saml/login_failed'
}))

// eslint-disable-next-line no-unused-vars
router.get('/login', requireIdpConfigured, (req, res, next) => {
  // Backward-compatible API for 1-step SAML behavior, in which the request does
  // not have a user identifier associated with a request identifier.
  //
  // Any client can call this route, so the request is size limited and parsed
  // strictly rather than with samlp.parseRequest(), which inflates without a
  // limit and logs one error per character of malformed XML (HAS-749).
  const parseSamlRequest = container.resolve('parseSamlRequest')
  let data
  try {
    data = parseSamlRequest(req.query.SAMLRequest)
  } catch (err) {
    rejectSamlMessage(res, 'AuthnRequest', err)
    return
  }
  if (settings.has('DEBUG_SAML')) {
    logger.debug('saml: parsed request: %o', data)
  }
  const forceAuthn = data.forceAuthn === 'true'
  req.session.authnRequest = {
    relayState: req.query.RelayState,
    id: data.id,
    issuer: data.issuer,
    destination: data.destination,
    acsUrl: data.assertionConsumerServiceURL,
    forceAuthn,
    context: data.requestedAuthnContext
  }
  // Use the client-generated request identifier as the "userId" so we can
  // recongize this request later in the success route as being a request
  // coming from another application.
  const startRequest = container.resolve('startRequest')
  const request = startRequest(data.id, forceAuthn)
  logger.debug('saml: new request %s for %s', request.id, data.id)
  // now that everything is set up, go through the normal login path
  const instanceId = settings.get('INSTANCE_ID')
  const generateLoginUrl = container.resolve('generateLoginUrl')
  generateLoginUrl('', request.id, instanceId).then((loginUrl) => {
    // After successful login with a possibly different protocol, signal the
    // other protocol to redirect back here so that the SAML response can be
    // sent back to the client application.
    req.session.successRedirect = '/saml/success'
    res.redirect(loginUrl)
  }).catch((err) => {
    logger.error('SAML login URL generation error: %o', err)
    res.render('error', {
      message: 'SAML login URL generation error: ' + err.message,
      details: 'Check the service logs for details.'
    })
  })
})

// Answer a SAML message that could not be decoded with 400 Bad Request. The
// error message never includes more than a short excerpt of the client input.
function rejectSamlMessage(res, kind, err) {
  logger.warning('saml: rejected SAML %s: %s', kind, err.message)
  res.status(400).render('error', {
    message: `SAML ${kind} rejected: ${err.message}`,
    details: 'Check the service logs for details.'
  })
}

// Refuse an oversized or malformed SAMLRequest or SAMLResponse before it
// reaches node-saml, which inflates redirect-binding messages without a size
// limit. Messages that pass are left for node-saml to process (HAS-749).
function checkSamlMessage(req, res, next) {
  const body = req.body || {}
  const fields = ['SAMLRequest', 'SAMLResponse']
  for (const field of fields) {
    const message = req.query[field] ?? body[field]
    if (message !== undefined) {
      try {
        container.resolve('decodeSamlMessage')(message)
      } catch (err) {
        rejectSamlMessage(res, field, err)
        return
      }
    }
  }
  next()
}

router.post('/sso', ensureStrategy, (req, res, next) => {
  // recover our request id from RelayState (echoed back by the IdP) rather
  // than the shared session, and forward it to /success and /login_failed
  // via query param so they can do the same (HAS-703)
  const requestId = (req.body && req.body.RelayState) || req.session.requestId
  // an IdP-initiated response has no request id at all, so leave rid off
  // rather than sending rid=undefined (HAS-752)
  const ridQuery = requestId ? `?rid=${encodeURIComponent(requestId)}` : ''
  const failureRedirect = `/saml/login_failed${ridQuery}`
  passport.authenticate('saml', {
    keepSessionInfo: true,
    successRedirect: `/saml/success${ridQuery}`,
    failureRedirect
  })(req, res, handleRejection(next, (err) => {
    // the IdP response was rejected, an expected outcome for a replayed
    // response, a stale tab, or an IdP-initiated launch carrying an
    // InResponseTo we never issued (HAS-751)
    if (requestId) {
      logger.warning('saml: rejected IdP response for request %s: %s', requestId, err.message)
    } else {
      logger.warning('saml: rejected IdP-initiated response: %s', err.message)
    }
    res.redirect(failureRedirect)
  }))
})

// eslint-disable-next-line no-unused-vars
router.get('/login_failed', (req, res, next) => {
  // we need a route that is not the login route lest we end up
  // in a redirect loop when a failure occurs
  res.render('login_failed')
})

function ensureAuthenticated(req, res, next) {
  if (req.isAuthenticated()) {
    next()
  } else {
    logger.debug('saml: session not authenticated')
    res.redirect('/')
  }
}

// eslint-disable-next-line no-unused-vars
router.get('/success', ensureAuthenticated, async (req, res, next) => {
  // Prefer the request id carried through RelayState (HAS-703); fall back to
  // the session value for the PROMPT_FOR_AUTHORIZATION path and the 1-step
  // IdP-initiated flow, neither of which set rid.
  const requestId = req.query.rid || req.session.requestId
  logger.debug('saml: /success, requestId: %s', requestId)
  delete req.session.successRedirect
  const findRequest = container.resolve('findRequest')
  const request = await findRequest(requestId)
  if (request) {
    // clear the request identifier from the user session
    delete req.session.requestId
    // Detect if this is a request from another application in which the
    // "userId" is the client-generated request identifier.
    const clientId = req.session.authnRequest ? req.session.authnRequest.id : undefined
    if (request.userId === clientId) {
      // This is the SAML 1-step route, in which we do not have a known user
      // identifier to associate with the request. Default to using the nameID.
      //
      // However, if a different protocol is configured as the default, then we
      // may have to fake the nameID to something, probably the email.
      const assignNameIdentifier = container.resolve('assignNameIdentifier')
      req.user = assignNameIdentifier(req.user)
      logger.debug('saml: 1-step mapping %s to result %o', req.user.nameID, req.user)
      const receiveUserProfile = container.resolve('receiveUserProfile')
      receiveUserProfile(request.id, req.user.nameID, req.user)
      try {
        const validateSamlRequest = container.resolve('validateSamlRequest')
        const matches = await validateSamlRequest(
          req.session.authnRequest.issuer,
          req.session.authnRequest.acsUrl
        )
        if (matches) {
          let idpOptions
          try {
            idpOptions = loadIdpOptions()
          } catch (err) {
            // never sign with a sample key (HAS-754)
            logger.error('saml: refusing to sign SAML response: %s', err.message)
            res.status(500).render('error', {
              message: IDP_UNAVAILABLE,
              details: ''
            })
            return
          }
          logger.debug('saml: preparing SAML response for %s', req.session.authnRequest.id)
          // Generate a new SAML response befitting of the request we received.
          const moreOptions = Object.assign({}, idpOptions, {
            audience: req.session.authnRequest.issuer,
            destination: req.session.authnRequest.acsUrl,
            recipient: req.session.authnRequest.acsUrl,
            inResponseTo: req.session.authnRequest.id,
            authnContextClassRef: 'urn:oasis:names:tc:SAML:2.0:ac:classes:PasswordProtectedTransport',
            sessionIndex: undefined,
            nameIdentifierFormat: req.user.nameIDFormat,
            includeAttributeNameFormat: true
          })
          if (req.session.authnRequest.context && req.session.authnRequest.context.authnContextClassRef) {
            moreOptions.authnContextClassRef = req.session.authnRequest.context.authnContextClassRef
          }
          const generateSamlResponse = container.resolve('generateSamlResponse')
          const resp = await generateSamlResponse(req.user, moreOptions, request.id)
          if (settings.has('DEBUG_SAML')) {
            // helpful for debugging, but too large to log unconditionally
            logger.debug('saml: full SAML response: %s', resp)
          }
          // render an HTML form to send the response back to the SP
          res.set('Content-Security-Policy', "script-src 'unsafe-inline'")
          res.render('samlresponse', {
            AcsUrl: req.session.authnRequest.acsUrl,
            SAMLResponse: Buffer.from(resp, 'utf-8').toString('base64'),
            RelayState: req.session.authnRequest.relayState
          })
          logger.debug('saml: SAML response rendered for %s', req.session.authnRequest.id)
        } else {
          logger.warning('saml: configured acsUrl for %s does not match %s',
            req.session.authnRequest.issuer,
            req.session.authnRequest.acsUrl)
          res.render('error', {
            message: 'SAML ACS URL mismatch',
            details: `SAML ACS URL ${req.session.authnRequest.acsUrl} does not match configuration`
          })
        }
      } catch (err) {
        logger.error('SAML response error: %o', err)
        res.render('error', {
          message: 'SAML response error: ' + err.message,
          details: 'Check the service logs for details.'
        })
      }
    } else {
      // "normal" success path, save user data for verification
      logger.debug('saml: mapping %s to result %o', request.userId, req.user)
      const receiveUserProfile = container.resolve('receiveUserProfile')
      receiveUserProfile(request.id, request.userId, req.user)
      const details = { name: req.user.nameID, profile: false }
      if (req.session.showProfileData) {
        details.profile = JSON.stringify(req.user, null, 2)
      }
      res.render('details', details)
    }
  } else {
    // Cookies were lost during the login process, either because the browser
    // does not like the security settings, or the load balancer does not have
    // sticky sessions enabled.
    logger.warning('saml: session/cookie missing request identifier')
    res.render('no_session', { name: req.user.nameID })
  }
})

// Scenario in which extension receives a SAML response from the client and
// needs it to be validated, as well as include the available user profile.
//
// eslint-disable-next-line no-unused-vars
router.post('/validate', requireIdpConfigured, async (req, res, next) => {
  try {
    const isClientAuthorized = container.resolve('isClientAuthorized')
    isClientAuthorized(req)
    let options
    try {
      options = loadIdpOptions()
    } catch (err) {
      // nothing can be validated with a sample key, since anyone could have
      // signed it (HAS-754)
      logger.error('saml: refusing to validate SAML response: %s', err.message)
      res.status(500).send(IDP_UNAVAILABLE)
      return
    }
    try {
      const validateSamlResponse = container.resolve('validateSamlResponse')
      // the audience is checked against IDP_CONFIG, and each assertion is
      // accepted only once, by the use case (HAS-734)
      const { profile, requestId } = await validateSamlResponse(options, req.body)
      // This is effectively the /requests/status route for the IdP scenario.
      // Merge the information available in the SAML response (typically just a
      // nameID) with the information provided by the identity provider.
      logger.debug('saml: validated POST response for %s', profile.nameID)
      // no need to wait for response, we should already have it
      const findUserProfile = container.resolve('findUserProfile')
      const user = await findUserProfile(requestId, 0)
      if (user) {
        const merged = Object.assign({}, profile, user.profile)
        res.json(merged)
      } else {
        res.json(profile)
      }
    } catch (err) {
      logger.error('saml: validation error: %s', err)
      res.status(400).send(`error: ${err}`)
    }
  } catch (err) {
    if (err.code) {
      logger.warning('saml: authorization failed (%s): %s', err.code, err.message)
      res.status(err.code).send(err.message)
    } else {
      logger.error('saml: unexpected error:', err)
      res.status(500).send(err.message)
    }
  }
})

router.get('/logout', ensureAuthenticated, (req, res, next) => {
  if (req.session.logoutRedirect) {
    // Login was performed via another protocol while the service was acting as
    // a SAML IdP, so return to that original protocol for logout.
    res.redirect(req.session.logoutRedirect)
  } else {
    next()
  }
}, ensureStrategy, passport.authenticate('saml', { samlFallback: 'logout-request' }))

function handleSLO(req, res) {
  req.session.destroy()
  res.render('logout_success')
}

// A logout message that fails validation (signature, InResponseTo, and so on)
// is rejected with a 400, like a malformed one, while faults on our side
// still reach the error handler as a 500 (HAS-752).
function authenticateLogout(req, res, next) {
  passport.authenticate('saml', { samlFallback: 'logout-request' })(req, res, handleRejection(next, (err) => {
    rejectSamlMessage(res, 'logout message', err)
  }))
}

// some services use GET and some use POST
router.get('/slo', checkSamlMessage, ensureStrategy, authenticateLogout, handleSLO)
router.post('/slo', checkSamlMessage, ensureStrategy, authenticateLogout, handleSLO)

// Read the contents of the public certificate to use for SAML.
function readPublicKey() {
  const setting = settings.has('SAML_CERT_FILE') ? 'SAML_CERT_FILE' : 'CERT_FILE'
  const contents = fs.readFileSync(settings.get(setting), 'utf-8')
  const groomKeyFile = container.resolve('groomKeyFile')
  return groomKeyFile(contents)
}

// Read the contents of the private key to use for SAML.
function readPrivateKey() {
  const setting = settings.has('SAML_KEY_FILE') ? 'SAML_KEY_FILE' : 'KEY_FILE'
  const contents = fs.readFileSync(settings.get(setting), 'utf-8')
  const groomKeyFile = container.resolve('groomKeyFile')
  return groomKeyFile(contents)
}

// Produce a "user" object that contains the information that passport-saml
// requires for logging out via SAML, as well as any exposed attributes.
function extractProfile(profile) {
  // we need these values to facilitate logout
  const basics = {
    nameID: profile.nameID,
    nameIDFormat: profile.nameIDFormat,
    sessionIndex: profile.sessionIndex
  }
  // peruse the SAML assertion result to find additional attributes
  const assertion = profile.getAssertion().Assertion
  const extras = {}
  if (assertion) {
    const statements = assertion.AttributeStatement
    if (statements) {
      for (const block of statements) {
        const attributes = block.Attribute
        if (attributes) {
          for (const attr of attributes) {
            // the strange property names and such come from the generic XML
            // parser which is simply translating the XML into JavaScript
            // objects in a one-to-one fashion
            extras[attr.$.Name] = attr.AttributeValue[0]._
          }
        }
      }
    }
  }
  return Object.assign({}, basics, extras)
}

// Remove secret, long, or boring entries from the configuration.
function scrubConfiguration(config) {
  return Object.fromEntries(Object.entries(config).filter(([key, value]) => {
    if (key === 'cert' || key === 'decryptionPvk' || key === 'privateKey') {
      // elide long and/or secret values
      return false
    }
    if (value === null || value === undefined) {
      // elide anything that is not interesting
      return false
    }
    return true
  }))
}

export default router
export { samlCacheProvider, resolveForceAuthnOptions }
