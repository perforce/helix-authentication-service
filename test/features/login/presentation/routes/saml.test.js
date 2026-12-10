//
// Copyright 2026 Perforce Software
//
import * as fs from 'node:fs'
import * as zlib from 'node:zlib'
import { assert } from 'chai'
import { after, afterEach, before, describe, it } from 'mocha'
import request from 'supertest'
// Load the test environment before the bulk of our code initializes, otherwise
// it will be too late due to the `import` early-binding behavior.
import 'helix-auth-svc/test/env.js'
import container from 'helix-auth-svc/lib/container.js'
import createApp from 'helix-auth-svc/lib/app.js'
import { resolveForceAuthnOptions, samlCacheProvider } from 'helix-auth-svc/lib/features/login/presentation/routes/saml.js'

const temporaryRepository = container.resolve('temporaryRepository')
const startRequest = container.resolve('startRequest')

describe('SAML InResponseTo cache provider (HAS-708)', function () {
  it('should return null for a key that was never saved', async function () {
    const result = await samlCacheProvider.getAsync('never-saved-' + Date.now())
    assert.isNull(result)
  })

  it('should retrieve a value after saving it', async function () {
    const key = 'has708-save-get-' + Date.now()
    await samlCacheProvider.saveAsync(key, 'some-instant-value')
    const result = await samlCacheProvider.getAsync(key)
    assert.equal(result, 'some-instant-value')
  })

  it('should no longer find a value after removing it', async function () {
    const key = 'has708-remove-' + Date.now()
    await samlCacheProvider.saveAsync(key, 'some-instant-value')
    const removed = await samlCacheProvider.removeAsync(key)
    assert.equal(removed, key)
    const result = await samlCacheProvider.getAsync(key)
    assert.isNull(result)
  })

  it('should return null when removing a key that does not exist', async function () {
    const removed = await samlCacheProvider.removeAsync('never-saved-' + Date.now())
    assert.isNull(removed)
  })

  it('should return null when removing a null key', async function () {
    const removed = await samlCacheProvider.removeAsync(null)
    assert.isNull(removed)
  })

  it('should recover a value saved by a different instance sharing the same store', async function () {
    // Simulates the exact scenario HAS-708 fixes: the AuthnRequest ID was
    // saved by whichever instance issued it (here, simulated by calling
    // saveAsync directly rather than through a real /saml/login/:id request),
    // and a *different* instance handling /saml/sso must still be able to
    // validate it via the same shared store.
    const key = 'has708-cross-instance-' + Date.now()
    await samlCacheProvider.saveAsync(key, new Date().toISOString())
    const result = await samlCacheProvider.getAsync(key)
    assert.isNotNull(result)
  })
})

describe('resolveForceAuthnOptions (HAS-709)', function () {
  // Registers a minimal, valid SAML provider so loadSamlOptions() (called
  // internally) succeeds rather than throwing for a missing/unconfigured
  // provider, letting these tests exercise the real forceAuthn-merging logic
  // end to end -- this is what actually guards against the original bug
  // (calling the async loadSamlOptions() without awaiting it, then setting
  // .forceAuthn on the Promise instead of the resolved options), since that
  // regression only shows up when the whole async chain is exercised.
  //
  // TidyAuthProviders reassigns `id` to `<protocol>-<index>` for any provider
  // whose configured id isn't identical to its protocol, so with a single
  // SAML provider registered the effective id is always 'saml-0' regardless
  // of what's set below.
  const providerId = 'saml-0'

  afterEach(function () {
    temporaryRepository.clear()
  })

  it('should apply forceAuthn from the request, overriding an unset provider default', async function () {
    temporaryRepository.set('AUTH_PROVIDERS', [{
      protocol: 'saml',
      signonUrl: 'https://saml.example.com/saml/sso',
      idpCertFile: 'certs/server.crt'
    }])
    const request = startRequest('testuser', true)
    const req = { query: { providerId }, session: {} }
    const options = await resolveForceAuthnOptions(req, request.id)
    assert.isTrue(options.forceAuthn)
  })

  it('should leave a provider-level forceAuthn untouched when the request does not request it', async function () {
    temporaryRepository.set('AUTH_PROVIDERS', [{
      protocol: 'saml',
      signonUrl: 'https://saml.example.com/saml/sso',
      idpCertFile: 'certs/server.crt',
      forceAuthn: true
    }])
    const request = startRequest('testuser', false)
    const req = { query: { providerId }, session: {} }
    const options = await resolveForceAuthnOptions(req, request.id)
    assert.isTrue(options.forceAuthn)
  })

  it('should not force authentication when neither provider nor request request it', async function () {
    temporaryRepository.set('AUTH_PROVIDERS', [{
      protocol: 'saml',
      signonUrl: 'https://saml.example.com/saml/sso',
      idpCertFile: 'certs/server.crt'
    }])
    const request = startRequest('testuser', false)
    const req = { query: { providerId }, session: {} }
    const options = await resolveForceAuthnOptions(req, request.id)
    assert.isFalse(options.forceAuthn)
  })
})

describe('SAML message size and parsing limits (HAS-749)', function () {
  // network calls on the build system can be very slow
  this.timeout(60000)
  let app
  const deflated = (xml) => zlib.deflateRawSync(Buffer.from(xml)).toString('base64')
  // a run of '<' after an unclosed root tag: compresses to a couple hundred
  // bytes, and used to block the service for seconds while logging gigabytes
  const attack = deflated('<samlp:AuthnRequest xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol" ID="x" ' + '<'.repeat(60000))

  before(async function () {
    app = await createApp()
    // the IdP configuration shipped with the service is empty (HAS-754)
    temporaryRepository.set('IDP_CONFIG', fs.readFileSync('test/fixtures/saml_idp.conf.cjs', 'utf8'))
  })

  after(function () {
    temporaryRepository.delete('IDP_CONFIG')
  })

  it('should reject a malformed SAMLRequest at /saml/login quickly', async function () {
    const start = Date.now()
    const res = await request(app).get('/saml/login').query({ SAMLRequest: attack })
    assert.equal(res.status, 400)
    assert.include(res.text, 'SAML AuthnRequest rejected')
    assert.isBelow(Date.now() - start, 1000)
  })

  it('should reject /saml/login without a SAMLRequest instead of hanging', async function () {
    const res = await request(app).get('/saml/login')
    assert.equal(res.status, 400)
    assert.include(res.text, 'missing')
  })

  it('should still accept a valid AuthnRequest at /saml/login', async function () {
    const xml = [
      '<samlp:AuthnRequest xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol"',
      ' xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion" ID="_has749valid" Version="2.0"',
      ' AssertionConsumerServiceURL="https://swarm.example.com/api/v10/session">',
      '<saml:Issuer>urn:swarm-example:sp</saml:Issuer>',
      '</samlp:AuthnRequest>'
    ].join('')
    const res = await request(app).get('/saml/login').query({ SAMLRequest: deflated(xml) })
    // goes on to the normal login path, as before
    assert.equal(res.status, 302)
  })

  it('should reject a malformed SAMLRequest at GET /saml/slo quickly', async function () {
    const start = Date.now()
    const res = await request(app).get('/saml/slo').query({ SAMLRequest: attack })
    assert.equal(res.status, 400)
    assert.include(res.text, 'SAML SAMLRequest rejected')
    assert.isBelow(Date.now() - start, 1000)
  })

  it('should reject an oversized SAMLResponse at GET /saml/slo', async function () {
    const res = await request(app).get('/saml/slo').query({ SAMLResponse: deflated('<a>' + 'x'.repeat(70000) + '</a>') })
    assert.equal(res.status, 400)
    assert.include(res.text, 'too large')
  })

  it('should reject a malformed SAMLResponse at POST /saml/slo', async function () {
    const res = await request(app).post('/saml/slo').type('form')
      .send({ SAMLResponse: Buffer.from('<samlp:LogoutResponse ' + '<'.repeat(1000)).toString('base64') })
    assert.equal(res.status, 400)
    assert.include(res.text, 'SAML SAMLResponse rejected')
  })
})

describe('SAML RelayState carries the request id (HAS-703)', function () {
  // network calls on the build system can be very slow
  this.timeout(60000)
  let app

  before(async function () {
    app = await createApp()
  })

  afterEach(function () {
    temporaryRepository.clear()
  })

  // Starts the SAML login for a new request and returns the RelayState of the
  // outbound AuthnRequest redirect, which the IdP echoes back on /saml/sso.
  async function relayStateFor(agent, userId) {
    const loginRequest = startRequest(userId, false)
    const res = await agent.get(`/saml/login/${loginRequest.id}`).query({ providerId: 'saml-0' })
    assert.equal(res.status, 302)
    const location = new URL(res.headers.location)
    assert.equal(location.origin + location.pathname, 'https://saml.example.com/saml/sso')
    assert.isNotNull(location.searchParams.get('SAMLRequest'))
    return { id: loginRequest.id, relayState: location.searchParams.get('RelayState') }
  }

  it('should send the request id as the RelayState of the AuthnRequest', async function () {
    temporaryRepository.set('AUTH_PROVIDERS', [{
      protocol: 'saml',
      signonUrl: 'https://saml.example.com/saml/sso',
      idpCertFile: 'certs/server.crt'
    }])
    const { id, relayState } = await relayStateFor(request.agent(app), 'testuser')
    assert.equal(relayState, id)
  })

  it('should give concurrent logins in one browser session their own RelayState', async function () {
    temporaryRepository.set('AUTH_PROVIDERS', [{
      protocol: 'saml',
      signonUrl: 'https://saml.example.com/saml/sso',
      idpCertFile: 'certs/server.crt'
    }])
    // one agent keeps one session cookie, like two tabs in the same browser,
    // so the second login overwrites the session's requestId
    const agent = request.agent(app)
    const first = await relayStateFor(agent, 'testuser')
    const second = await relayStateFor(agent, 'testuser')
    assert.notEqual(first.id, second.id)
    assert.equal(first.relayState, first.id)
    assert.equal(second.relayState, second.id)
  })
})

describe('SAML response rejection at /saml/sso (HAS-751)', function () {
  // network calls on the build system can be very slow
  this.timeout(60000)
  let app
  // an unsigned response to an AuthnRequest this service never issued, as
  // with a replayed response or an IdP-initiated launch that carries its own
  // InResponseTo
  const response = Buffer.from([
    '<samlp:Response xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol"',
    ' xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion" ID="_has751" Version="2.0"',
    ' IssueInstant="2026-12-07T00:00:00Z" InResponseTo="_nevershown">',
    '<saml:Issuer>https://saml.example.com</saml:Issuer>',
    '<samlp:Status><samlp:StatusCode Value="urn:oasis:names:tc:SAML:2.0:status:Success"/></samlp:Status>',
    '</samlp:Response>'
  ].join('')).toString('base64')

  before(async function () {
    app = await createApp()
  })

  afterEach(function () {
    temporaryRepository.clear()
  })

  it('should send a rejected response to the login failed page', async function () {
    temporaryRepository.set('AUTH_PROVIDERS', [{
      protocol: 'saml',
      signonUrl: 'https://saml.example.com/saml/sso',
      idpCertFile: 'certs/server.crt'
    }])
    const res = await request(app).post('/saml/sso').type('form')
      .send({ SAMLResponse: response, RelayState: 'has751' })
    assert.equal(res.status, 302)
    assert.equal(res.headers.location, '/saml/login_failed?rid=has751')
  })

  it('should leave rid off for an IdP-initiated response (HAS-752)', async function () {
    temporaryRepository.set('AUTH_PROVIDERS', [{
      protocol: 'saml',
      signonUrl: 'https://saml.example.com/saml/sso',
      idpCertFile: 'certs/server.crt'
    }])
    // no RelayState and no session, as with a launch from the IdP portal
    const res = await request(app).post('/saml/sso').type('form')
      .send({ SAMLResponse: response })
    assert.equal(res.status, 302)
    assert.equal(res.headers.location, '/saml/login_failed')
  })

  it('should reject a logout message that fails validation with a 400 (HAS-752)', async function () {
    temporaryRepository.set('AUTH_PROVIDERS', [{
      protocol: 'saml',
      signonUrl: 'https://saml.example.com/saml/sso',
      idpCertFile: 'certs/server.crt'
    }])
    // well formed, so it gets past checkSamlMessage, but unsigned
    const logoutRequest = Buffer.from([
      '<samlp:LogoutRequest xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol"',
      ' xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion" ID="_has752" Version="2.0"',
      ' IssueInstant="2026-12-08T00:00:00Z">',
      '<saml:Issuer>https://saml.example.com</saml:Issuer>',
      '<saml:NameID>jackson</saml:NameID>',
      '</samlp:LogoutRequest>'
    ].join('')).toString('base64')
    const res = await request(app).post('/saml/slo').type('form')
      .send({ SAMLRequest: logoutRequest })
    assert.equal(res.status, 400)
    assert.include(res.text, 'SAML logout message rejected')
  })

  it('should still report a fault on our side at /saml/slo as a server error (HAS-752)', async function () {
    temporaryRepository.set('AUTH_PROVIDERS', [{
      protocol: 'saml',
      signonUrl: 'https://saml.example.com/saml/sso',
      idpCertFile: 'certs/server.crt'
    }])
    const logoutResponse = Buffer.from([
      '<samlp:LogoutResponse xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol"',
      ' xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion" ID="_has752r" Version="2.0"',
      ' IssueInstant="2026-12-08T00:00:00Z" InResponseTo="_nevershown">',
      '<saml:Issuer>https://saml.example.com</saml:Issuer>',
      '<samlp:Status><samlp:StatusCode Value="urn:oasis:names:tc:SAML:2.0:status:Success"/></samlp:Status>',
      '</samlp:LogoutResponse>'
    ].join('')).toString('base64')
    // the InResponseTo lookup fails, as when Redis is unreachable
    const redisConnector = await container.resolve('redisConnector')
    const get = redisConnector.get
    redisConnector.get = async () => { throw new Error('connection refused') }
    try {
      const res = await request(app).post('/saml/slo').type('form')
        .send({ SAMLResponse: logoutResponse })
      assert.equal(res.status, 500)
    } finally {
      redisConnector.get = get
    }
  })

  it('should still report a fault on our side as a server error', async function () {
    temporaryRepository.set('AUTH_PROVIDERS', [{
      protocol: 'saml',
      signonUrl: 'https://saml.example.com/saml/sso',
      idpCertFile: 'certs/server.crt'
    }])
    // the InResponseTo lookup fails, as when Redis is unreachable, which is
    // not the fault of the IdP response
    const redisConnector = await container.resolve('redisConnector')
    const get = redisConnector.get
    redisConnector.get = async () => { throw new Error('connection refused') }
    try {
      const res = await request(app).post('/saml/sso').type('form')
        .send({ SAMLResponse: response, RelayState: 'has751' })
      assert.equal(res.status, 500)
    } finally {
      redisConnector.get = get
    }
  })
})

describe('SAML identity provider routes (HAS-754)', function () {
  // network calls on the build system can be very slow
  this.timeout(60000)
  let app
  const idpConfig = fs.readFileSync('test/fixtures/saml_idp.conf.cjs', 'utf8')
  // body of the sample server certificate, which must never be published
  const sampleCertLine = fs.readFileSync('certs/server.crt', 'utf8').split('\n')[1]

  before(async function () {
    app = await createApp()
  })

  afterEach(function () {
    temporaryRepository.clear()
  })

  it('should not offer the IdP routes when no service provider is configured', async function () {
    temporaryRepository.set('IDP_CONFIG', {})
    for (const [method, url] of [['get', '/saml/idp/metadata'], ['get', '/saml/login'], ['post', '/saml/validate']]) {
      const res = await request(app)[method](url)
      assert.equal(res.status, 404, `${method} ${url}`)
    }
  })

  it('should refuse to publish IdP metadata with a sample key', async function () {
    // the test configuration uses certs/server.crt and certs/server.key
    temporaryRepository.set('IDP_CONFIG', idpConfig)
    const res = await request(app).get('/saml/idp/metadata')
    assert.equal(res.status, 500)
    assert.include(res.text, 'SAML IdP is not available')
    assert.notInclude(res.text, sampleCertLine)
    assert.notInclude(res.text, 'sample')
  })

  it('should refuse to validate a SAML response with a sample key', async function () {
    temporaryRepository.set('IDP_CONFIG', idpConfig)
    temporaryRepository.set('ASSUME_CLIENT_AUTHORIZED', 'true')
    const res = await request(app).post('/saml/validate').type('form').send({ SAMLResponse: 'unused' })
    assert.equal(res.status, 500)
    assert.include(res.text, 'SAML IdP is not available')
    assert.notInclude(res.text, 'sample')
  })

  it('should refuse a sample key given as the SAML key alone', async function () {
    // an own certificate does not help if the signing key is a sample
    temporaryRepository.set('IDP_CONFIG', idpConfig)
    temporaryRepository.set('SAML_CERT_FILE', 'test/fixtures/expired_server.crt')
    temporaryRepository.set('SAML_KEY_FILE', 'certs/cluster.key')
    const res = await request(app).get('/saml/idp/metadata')
    assert.equal(res.status, 500)
  })

  it('should publish IdP metadata with a certificate and key of your own', async function () {
    temporaryRepository.set('IDP_CONFIG', idpConfig)
    temporaryRepository.set('SAML_CERT_FILE', 'test/fixtures/expired_server.crt')
    temporaryRepository.set('SAML_KEY_FILE', 'test/fixtures/expired_server.key')
    const ownCertLine = fs.readFileSync('test/fixtures/expired_server.crt', 'utf8').split('\n')[1]
    const res = await request(app).get('/saml/idp/metadata')
    assert.equal(res.status, 200)
    assert.match(res.headers['content-type'], /xml/)
    assert.include(res.text, 'urn:auth-service:idp')
    assert.include(res.text, ownCertLine.slice(0, 40))
  })
})
