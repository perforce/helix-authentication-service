//
// Copyright 2026 Perforce Software
//
import { assert } from 'chai'
import { after, describe, it, run } from 'mocha'
import request from 'supertest'
// Load the test environment before the bulk of our code initializes, otherwise
// it will be too late due to the `import` early-binding behavior.
import 'helix-auth-svc/test/env.js'
import createApp from 'helix-auth-svc/lib/app.js'
import container from 'helix-auth-svc/lib/container.js'

const temporaryRepository = container.resolve('temporaryRepository')

setTimeout(function () {
  describe('Express app settings', function () {
    // network calls on the build system can be very slow
    this.timeout(60000)

    after(function () {
      temporaryRepository.delete('TRUST_PROXY')
    })

    it('should enable trust proxy for TRUST_PROXY=true', async function () {
      temporaryRepository.set('TRUST_PROXY', 'true')
      const app = await createApp()
      assert.isTrue(app.get('trust proxy'))
    })

    it('should disable trust proxy for TRUST_PROXY=false', async function () {
      // Boolean('false') is true, which used to enable trust proxy (HAS-727)
      temporaryRepository.set('TRUST_PROXY', 'false')
      const app = await createApp()
      assert.isFalse(app.get('trust proxy'))
    })

    it('should pass other TRUST_PROXY values through', async function () {
      temporaryRepository.set('TRUST_PROXY', 'loopback')
      const app = await createApp()
      assert.equal(app.get('trust proxy'), 'loopback')
    })
  })

  describe('Admin interface without HTTPS (HAS-742)', function () {
    // network calls on the build system can be very slow
    this.timeout(60000)

    after(function () {
      temporaryRepository.delete('SVC_BASE_URI')
    })

    it('should explain that HTTPS is required when nothing uses HTTPS', async function () {
      temporaryRepository.set('SVC_BASE_URI', 'http://localhost:3000')
      const app = await createApp()
      const res = await request(app).get('/admin/')
      assert.equal(res.status, 403)
      assert.include(res.text, 'must be accessed using HTTPS')
      assert.notInclude(res.get('Content-Security-Policy'), 'upgrade-insecure-requests')
    })

    it('should pass through a request forwarded by a TLS proxy', async function () {
      temporaryRepository.set('SVC_BASE_URI', 'http://localhost:3000')
      const app = await createApp()
      const res = await request(app).get('/admin/').set('X-Forwarded-Proto', 'https')
      assert.notEqual(res.status, 403)
    })

    it('should not interfere when SVC_BASE_URI uses https', async function () {
      temporaryRepository.set('SVC_BASE_URI', 'https://localhost:3000')
      const app = await createApp()
      const res = await request(app).get('/admin/')
      assert.notEqual(res.status, 403)
    })
  })

  run()
}, 500)
