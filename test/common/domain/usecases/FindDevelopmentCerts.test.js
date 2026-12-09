//
// Copyright 2026 Perforce Software
//
import { AssertionError } from 'node:assert'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { assert } from 'chai'
import { after, before, describe, it } from 'mocha'
import { MapSettingsRepository } from 'helix-auth-svc/lib/common/data/repositories/MapSettingsRepository.js'
import FindDevelopmentCerts from 'helix-auth-svc/lib/common/domain/usecases/FindDevelopmentCerts.js'

describe('FindDevelopmentCerts use case', function () {
  let tmpdir

  before(function () {
    tmpdir = fs.mkdtempSync(path.join(os.tmpdir(), 'has750-'))
  })

  after(function () {
    fs.rmSync(tmpdir, { recursive: true, force: true })
  })

  it('should raise an error for invalid input', function () {
    assert.throws(() => FindDevelopmentCerts({ settingsRepository: null }), AssertionError)
  })

  it('should find nothing when no certificate is configured', function () {
    const settingsRepository = new MapSettingsRepository()
    assert.isEmpty(FindDevelopmentCerts({ settingsRepository })())
  })

  it('should find the development certificates by fingerprint', function () {
    const settingsRepository = new MapSettingsRepository()
    settingsRepository.set('CERT_FILE', 'certs/server.crt')
    settingsRepository.set('SAML_CERT_FILE', 'certs/cluster.crt')
    assert.deepEqual(FindDevelopmentCerts({ settingsRepository })(), ['CERT_FILE', 'SAML_CERT_FILE'])
  })

  it('should find a development certificate copied to another path', function () {
    const copy = path.join(tmpdir, 'my-server.crt')
    fs.copyFileSync('certs/server.crt', copy)
    const settingsRepository = new MapSettingsRepository()
    settingsRepository.set('CERT_FILE', copy)
    assert.deepEqual(FindDevelopmentCerts({ settingsRepository })(), ['CERT_FILE'])
  })

  it('should ignore a certificate of your own', function () {
    const settingsRepository = new MapSettingsRepository()
    settingsRepository.set('CERT_FILE', 'test/fixtures/expired_server.crt')
    assert.isEmpty(FindDevelopmentCerts({ settingsRepository })())
  })

  it('should check only the leaf certificate of a bundle', function () {
    const own = fs.readFileSync('test/fixtures/expired_server.crt', 'utf8')
    const dev = fs.readFileSync('certs/server.crt', 'utf8')
    const ownFirst = path.join(tmpdir, 'own-first.pem')
    fs.writeFileSync(ownFirst, own + dev)
    const devFirst = path.join(tmpdir, 'dev-first.pem')
    fs.writeFileSync(devFirst, dev + own)
    const settingsRepository = new MapSettingsRepository()
    settingsRepository.set('CERT_FILE', ownFirst)
    assert.isEmpty(FindDevelopmentCerts({ settingsRepository })())
    settingsRepository.set('CERT_FILE', devFirst)
    assert.deepEqual(FindDevelopmentCerts({ settingsRepository })(), ['CERT_FILE'])
  })

  it('should ignore a missing or unreadable file', function () {
    const settingsRepository = new MapSettingsRepository()
    settingsRepository.set('CERT_FILE', path.join(tmpdir, 'does-not-exist.crt'))
    settingsRepository.set('SAML_CERT_FILE', 'certs/README.md')
    assert.isEmpty(FindDevelopmentCerts({ settingsRepository })())
  })
})
