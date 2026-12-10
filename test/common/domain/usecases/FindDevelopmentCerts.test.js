//
// Copyright 2026 Perforce Software
//
import { AssertionError } from 'node:assert'
import * as crypto from 'node:crypto'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { assert } from 'chai'
import { after, before, describe, it } from 'mocha'
import { MapSettingsRepository } from 'helix-auth-svc/lib/common/data/repositories/MapSettingsRepository.js'
import FindDevelopmentCerts, {
  isSampleKeyFile,
  isSampleKeyPem
} from 'helix-auth-svc/lib/common/domain/usecases/FindDevelopmentCerts.js'

describe('FindDevelopmentCerts use case', function () {
  let tmpdir

  before(function () {
    tmpdir = fs.mkdtempSync(path.join(os.tmpdir(), 'has754-'))
  })

  after(function () {
    fs.rmSync(tmpdir, { recursive: true, force: true })
  })

  it('should raise an error for invalid input', function () {
    assert.throws(() => FindDevelopmentCerts({ settingsRepository: null }), AssertionError)
  })

  it('should find nothing when nothing is configured', function () {
    const settingsRepository = new MapSettingsRepository()
    assert.isEmpty(FindDevelopmentCerts({ settingsRepository })())
  })

  it('should find every setting that uses a sample certificate or key', function () {
    const settingsRepository = new MapSettingsRepository()
    settingsRepository.set('CERT_FILE', 'certs/server.crt')
    settingsRepository.set('KEY_FILE', 'certs/server.key')
    settingsRepository.set('SAML_CERT_FILE', 'certs/cluster.crt')
    settingsRepository.set('SAML_KEY_FILE', 'certs/cluster.key')
    settingsRepository.set('CA_CERT_FILE', 'certs/ca.crt')
    assert.deepEqual(FindDevelopmentCerts({ settingsRepository })(), [
      'CERT_FILE', 'KEY_FILE', 'SAML_CERT_FILE', 'SAML_KEY_FILE', 'CA_CERT_FILE'
    ])
  })

  it('should find a sample key copied to another path', function () {
    const copy = path.join(tmpdir, 'my-server.key')
    fs.copyFileSync('certs/server.key', copy)
    const settingsRepository = new MapSettingsRepository()
    settingsRepository.set('SAML_KEY_FILE', copy)
    assert.deepEqual(FindDevelopmentCerts({ settingsRepository })(), ['SAML_KEY_FILE'])
  })

  it('should find a sample key in the traditional RSA format', function () {
    assert.isTrue(isSampleKeyFile('certs/server-rsa.key'))
  })

  it('should find a certificate reissued on a sample key', function () {
    // a new certificate on the same key differs only in the certificate, so
    // matching on the public key is what catches it
    const original = fs.readFileSync('certs/server.crt', 'utf8')
    const pub = crypto.createPublicKey(original).export({ type: 'spki', format: 'pem' })
    assert.isTrue(isSampleKeyPem(pub))
  })

  it('should ignore a certificate and key of your own', function () {
    const settingsRepository = new MapSettingsRepository()
    settingsRepository.set('CERT_FILE', 'test/fixtures/expired_server.crt')
    settingsRepository.set('KEY_FILE', 'test/fixtures/expired_server.key')
    settingsRepository.set('CA_CERT_FILE', 'test/fixtures/expired_ca.crt')
    assert.isEmpty(FindDevelopmentCerts({ settingsRepository })())
  })

  it('should ignore a freshly generated key', function () {
    const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 })
    const keyfile = path.join(tmpdir, 'fresh.key')
    fs.writeFileSync(keyfile, privateKey.export({ type: 'pkcs8', format: 'pem' }))
    assert.isFalse(isSampleKeyFile(keyfile))
  })

  it('should check only the leaf certificate of the service certificate', function () {
    const own = fs.readFileSync('test/fixtures/expired_server.crt', 'utf8')
    const sample = fs.readFileSync('certs/server.crt', 'utf8')
    const ownFirst = path.join(tmpdir, 'own-first.pem')
    fs.writeFileSync(ownFirst, own + sample)
    const sampleFirst = path.join(tmpdir, 'sample-first.pem')
    fs.writeFileSync(sampleFirst, sample + own)
    const settingsRepository = new MapSettingsRepository()
    settingsRepository.set('CERT_FILE', ownFirst)
    assert.isEmpty(FindDevelopmentCerts({ settingsRepository })())
    settingsRepository.set('CERT_FILE', sampleFirst)
    assert.deepEqual(FindDevelopmentCerts({ settingsRepository })(), ['CERT_FILE'])
  })

  it('should check every certificate in a CA bundle', function () {
    const own = fs.readFileSync('test/fixtures/expired_ca.crt', 'utf8')
    const sample = fs.readFileSync('certs/ca.crt', 'utf8')
    const bundle = path.join(tmpdir, 'bundle.pem')
    fs.writeFileSync(bundle, own + sample)
    const settingsRepository = new MapSettingsRepository()
    settingsRepository.set('CA_CERT_FILE', bundle)
    assert.deepEqual(FindDevelopmentCerts({ settingsRepository })(), ['CA_CERT_FILE'])
  })

  it('should ignore a missing, unreadable, or non-PEM file', function () {
    const settingsRepository = new MapSettingsRepository()
    settingsRepository.set('CERT_FILE', path.join(tmpdir, 'does-not-exist.crt'))
    settingsRepository.set('SAML_CERT_FILE', 'certs/README.md')
    settingsRepository.set('KEY_FILE', 'certs/server.p12')
    assert.isEmpty(FindDevelopmentCerts({ settingsRepository })())
  })
})
