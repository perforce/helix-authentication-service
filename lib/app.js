//
// Copyright 2020 Perforce Software
//
import createError from 'http-errors'
import express from 'express'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'
import session from 'express-session'
import morgan from 'morgan'
import helmet from 'helmet'
import passport from 'passport'
import { RedisStore } from 'connect-redis'
import memorystore from 'memorystore'
import container from 'helix-auth-svc/lib/container.js'
import indexRouter from 'helix-auth-svc/routes/index.js'
import livenessRouter from 'helix-auth-svc/routes/liveness.js'
import statusRouter from 'helix-auth-svc/routes/status.js'
import oauthRouter from 'helix-auth-svc/lib/features/login/presentation/routes/oauth.js'
import multiRouter from 'helix-auth-svc/lib/features/login/presentation/routes/multi.js'
import oidcRouter from 'helix-auth-svc/lib/features/login/presentation/routes/oidc.js'
import validateRouter from 'helix-auth-svc/lib/features/login/presentation/routes/validate.js'
import requestsRouter from 'helix-auth-svc/lib/features/login/presentation/routes/requests.js'
import samlRouter from 'helix-auth-svc/lib/features/login/presentation/routes/saml.js'
import usersRouter from 'helix-auth-svc/lib/features/scim/presentation/routes/users.js'
import groupsRouter from 'helix-auth-svc/lib/features/scim/presentation/routes/groups.js'
import settingsRouter from 'helix-auth-svc/lib/features/admin/presentation/routes/settings.js'
import tokensRouter from 'helix-auth-svc/lib/features/admin/presentation/routes/tokens.js'
import { DEFAULT_SECRET } from 'helix-auth-svc/lib/constants.js'

// start the debug logging, show dotenv results if any
const logger = container.resolve('logger')
const settings = container.resolve('settingsRepository')
const generateFormAction = container.resolve('generateFormAction')
const getProvisioningDomains = container.resolve('getProvisioningDomains')
const getSessionSecret = container.resolve('getSessionSecret')
const findDevelopmentCerts = container.resolve('findDevelopmentCerts')

// Giant function to allow for rebuilding the Express application to apply any
// environmental changes made at runtime.
export default async function createApp() {
  detectMisconfiguration()
  // resolve the secret first so a misconfiguration fails fast, before any
  // attempt to connect to Redis
  const sessionSecret = getSessionSecret()
  const app = express()
  app.use(helmet({
    contentSecurityPolicy: {
      directives: {
        "form-action": await generateFormAction()
      }
    }
  }))

  // view engine setup
  const _dirname = path.dirname(fileURLToPath(import.meta.url))
  app.set('views', [
    path.join(_dirname, '..', 'views'),
    path.join(_dirname, 'features', 'login', 'presentation', 'pages')
  ])
  app.set('view engine', 'ejs')
  app.locals.title = 'P4 Authentication Service'

  const logging = settings.get('LOGGING')
  if (logging) {
    if (logging !== 'none') {
      app.use(morgan('combined', { stream: logger.stream }))
    }
  } else {
    // Use 'common' instead of 'dev' to avoid logging with color, which makes the
    // captured output more difficult to read.
    app.use(morgan('common'))
  }
  app.use(express.json({ type: ['application/scim+json', 'application/json'] }))
  app.use(express.urlencoded({ extended: false }))
  // Express 5's body-parser leaves req.body as undefined when the request has
  // no matching body/content-type, whereas Express 4 always defaulted it to
  // {}. Restore that default so downstream handlers can keep assuming an
  // object is always present.
  app.use((req, res, next) => {
    if (req.body === undefined) {
      req.body = {}
    }
    next()
  })
  const trustProxy = settings.get('TRUST_PROXY')
  if (trustProxy) {
    // Set the express.js 'trust proxy' setting to allow for serving secure
    // content on an insecure connection (http) when behind a proxy that performs
    // SSL termination (e.g. HAProxy). In such a situation, the connection to the
    // client is secure, and therefore the service can set a "secure" cookie and
    // trust the client will send it back on the next request.
    if (trustProxy === 'true' || trustProxy === 'false') {
      // N.B. Boolean('false') is true, so compare the string (HAS-727)
      app.set('trust proxy', trustProxy === 'true')
    } else {
      app.set('trust proxy', trustProxy)
    }
  }
  let sessionStore
  const usingRedis = settings.get('REDIS_URL') || settings.get('SENTINEL_CONFIG')
  if (usingRedis) {
    // redisConnector is registered as an async factory since resolving a
    // Redis Sentinel configuration is inherently asynchronous (HAS-706)
    const connector = await container.resolve('redisConnector')
    sessionStore = new RedisStore({ client: connector.client() })
  } else {
    const MemoryStore = memorystore(session)
    sessionStore = new MemoryStore({ checkPeriod: 86400000 })
  }
  // The session cookie is only used by the SAML and OIDC login routes, to
  // correlate request state (requestId, code_verifier, etc.) across the
  // redirect to/from the identity provider -- which is also why it needs
  // `sameSite: 'none'` (the IdP posts/redirects back cross-site). Scope the
  // cookie to those two path prefixes so no other route (admin, SCIM,
  // liveness, etc.) ever receives a session cookie at all, removing that CSRF
  // surface entirely rather than adding compensating controls (HAS-682).
  app.use(['/saml', '/oidc'], session({
    store: sessionStore,
    cookie: {
      path: '/',
      httpOnly: true,
      sameSite: 'none',
      secure: 'auto',
      maxAge: 3600000
    },
    name: 'JSESSIONID',
    secret: sessionSecret,
    resave: false,
    rolling: true,
    saveUninitialized: false
  }))
  app.use(express.static(path.join(_dirname, '..', 'public')))
  // Required globally for the stateless Bearer/JWT strategies used by the
  // admin and SCIM routes (all of which pass `{ session: false }`).
  // passport.session() is intentionally NOT applied here -- the saml and oidc
  // routers already apply their own copy, scoped alongside the session
  // cookie above, and nothing else in the app uses session-based passport.
  app.use(passport.initialize())

  if (settings.getBool('ADMIN_ENABLED')) {
    if (!isHttpsConfigured()) {
      // The CSP upgrade-insecure-requests directive makes the browser load the
      // admin scripts over https, which fails when nothing serves https, and
      // the page is left blank; explain the problem instead (HAS-742).
      app.use('/admin', requireHttpsForAdmin)
    }
    app.use('/admin', express.static(path.join(_dirname, '..', 'private', 'admin')))
    app.get('/admin/{*splat}', function (req, res) {
      res.sendFile(path.join(_dirname, '..', 'private', 'admin', 'index.html'))
    })
    app.use('/settings', settingsRouter)
    app.use('/tokens', tokensRouter)
  }
  app.use('/liveness', livenessRouter)
  app.use('/multi', multiRouter)
  app.use('/oauth', oauthRouter)
  app.use('/oidc', oidcRouter)
  if (settings.getBool('VALIDATE_ENABLED')) {
    // This API could possibly be used to reveal configuration details as the
    // usecase is intended to make diagnostics as easy as possible, but in so
    // doing, details are exposed to the client.
    app.use('/validate', validateRouter)
  }
  app.use('/requests', requestsRouter)
  app.use('/saml', samlRouter)
  // Only expose the SCIM endpoint when provisioning is actually configured
  // with a real bearer token -- an unconfigured (or still-default) install
  // gets a clean 404 instead of a live, publicly-known-credential-protected
  // endpoint (HAS-711).
  const scimProviders = await getProvisioningDomains()
  if (scimProviders.length > 0) {
    app.use('/scim/v2/Groups', groupsRouter)
    app.use('/scim/v2/Users', usersRouter)
  }
  if (settings.getBool('STATUS_ENABLED')) {
    app.use('/status', statusRouter)
  }
  if (settings.getBool('HOME_PAGE_ENABLED')) {
    app.use('/', indexRouter)
  }

  // catch 404 and forward to error handler
  app.use((req, res, next) => {
    next(createError(404))
  })

  // error handler
  //
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    // render the error page
    res.status(err.status || 500)
    if (err.name !== 'NotFoundError') {
      // log errors that are _not_ the frequently occurring 404
      logger.error('unhandled error: %s, %s', err, err.stack)
      logAdditionalHelp(err)
    }
    res.render('error', {
      message: err.message,
      details: 'Check the service logs for "unhandled error".'
    })
  })
  return app
}

// Log warnings for any configuration that looks suspicious.
function detectMisconfiguration() {
  // running behind a reverse proxy but did not set "TRUST_PROXY"?
  const protocol = settings.get('PROTOCOL')
  const baseUri = settings.get('SVC_BASE_URI')
  const trustProxy = settings.get('TRUST_PROXY')
  if (protocol && baseUri && !trustProxy) {
    if (protocol === 'http' && baseUri.startsWith('https://')) {
      logger.warning('app: should set TRUST_PROXY if using reverse proxy')
    }
  }
  const bearerToken = settings.get('BEARER_TOKEN')
  if (bearerToken) {
    const bearerFile = fs.statSync(bearerToken, { throwIfNoEntry: false })
    if (bearerFile && bearerFile.isFile()) {
      logger.warning('app: BEARER_TOKEN appears to be a file, should use BEARER_TOKEN_FILE')
    }
    if (bearerToken.trim() === DEFAULT_SECRET) {
      logger.warning('app: BEARER_TOKEN is set to the well-known default value; SCIM provisioning is disabled')
    }
  }
  const provisioning = settings.get('PROVISIONING')
  if (provisioning && Array.isArray(provisioning.providers)) {
    for (const provider of provisioning.providers) {
      if (readProviderToken(provider)?.trim() === DEFAULT_SECRET) {
        logger.warning('app: provisioning provider %s uses the well-known default bearer token; SCIM provisioning for that domain is disabled', provider.domain)
      }
    }
  }
  // The private keys of the sample certificates are public, so anyone can
  // impersonate a service using them, or sign what it trusts (HAS-754).
  for (const name of findDevelopmentCerts()) {
    if (name === 'CA_CERT_FILE') {
      logger.error('app: CA_CERT_FILE contains the sample certificate authority shipped with P4AS, whose private key is public, so anyone can create a client certificate it accepts; use your own CA, or set CLIENT_CERT_FP (and leave CLIENT_CERT_CN unset, as a common name is easily copied) to accept only your extension\'s client certificate')
    } else {
      logger.error('app: %s is a sample certificate or key shipped with P4AS, whose private key is public; replace it with a certificate and key of your own (bin/certgen.js can create them)', name)
    }
  }
  if (settings.getBool('ADMIN_ENABLED') && !settings.getBool('STATUS_ENABLED')) {
    logger.warning('app: ADMIN_ENABLED requires STATUS_ENABLED, admin dashboard will not work')
  }
  if (settings.getBool('ADMIN_ENABLED') && !isHttpsConfigured()) {
    logger.warning('app: ADMIN_ENABLED requires HTTPS, the admin web interface must be accessed using https://; set PROTOCOL=https, or use a TLS-terminating reverse proxy with SVC_BASE_URI starting with https://')
  }
}

// HTTPS is in use if the service itself serves https, or if SVC_BASE_URI says
// a reverse proxy terminates TLS in front of it (PROTOCOL=http with an https
// base URI).
function isHttpsConfigured() {
  if (settings.get('PROTOCOL') === 'https') {
    return true
  }
  const baseUri = settings.get('SVC_BASE_URI')
  return typeof baseUri === 'string' && baseUri.startsWith('https://')
}

// Explain why the admin web interface cannot be used over plain http, rather
// than serving a page that stays blank (HAS-742). A request that a TLS proxy
// forwarded is passed through, in case the proxy was not configured.
function requireHttpsForAdmin(req, res, next) {
  if (req.secure || req.get('X-Forwarded-Proto') === 'https') {
    return next()
  }
  // the page's own stylesheets would also be upgraded to https and fail to
  // load, so leave that directive out for this response only
  res.set('Content-Security-Policy', "default-src 'self'")
  res.status(403).render('error', {
    message: 'The administrative interface must be accessed using HTTPS.',
    details: 'Configure the service to use HTTPS (PROTOCOL=https), or place it behind a reverse proxy that terminates TLS, and then open the admin page with an https:// address.'
  })
}

// Return the bearer token of a provisioning provider, reading the token file if
// that has not happened yet; errors are left for GetProvisioningDomains to
// report.
function readProviderToken(provider) {
  if (typeof provider.bearerToken === 'string') {
    return provider.bearerToken
  }
  if (provider.bearerTokenFile) {
    try {
      return fs.readFileSync(provider.bearerTokenFile, 'utf-8')
    } catch {
      return undefined
    }
  }
  return undefined
}

function logAdditionalHelp(err) {
  if (err.message) {
    if (err.message.includes('Invalid signature')) {
      logger.warning('help: if the IdP is not signing assertions, set SAML_WANT_ASSERTION_SIGNED=false in .env file -- SECURITY: this lets unsigned, forgeable assertions through, so only disable it if the IdP signs the enclosing response instead')
    } else if (err.message.includes('Invalid document signature')) {
      logger.warning('help: if the IdP is not signing the response, set SAML_WANT_RESPONSE_SIGNED=false in .env file -- SECURITY: this lets unsigned, forgeable responses through, so only disable it if the IdP signs each assertion instead')
    }
  }
}
