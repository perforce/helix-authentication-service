//
// Copyright 2026 Perforce Software
//
import * as crypto from 'node:crypto'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { assert } from 'chai'
import { after, before, describe, it } from 'mocha'
import {
  DEFAULT_VALIDITY_YEARS,
  generateAuthority,
  generateCertificate,
  writeKeyPair
} from 'helix-auth-svc/lib/common/certificates.js'
import { isSampleKeyPem } from 'helix-auth-svc/lib/common/domain/usecases/FindDevelopmentCerts.js'

describe('Certificate generation', function () {
  let tmpdir
  let authority

  before(function () {
    tmpdir = fs.mkdtempSync(path.join(os.tmpdir(), 'certificates-'))
    authority = generateAuthority({ commonName: 'TestAuthority' })
  })

  after(function () {
    fs.rmSync(tmpdir, { recursive: true, force: true })
  })

  it('should generate a certificate authority', function () {
    const ca = new crypto.X509Certificate(authority.certificate)
    assert.equal(ca.subject, 'CN=TestAuthority')
    assert.equal(ca.issuer, 'CN=TestAuthority')
    assert.isTrue(ca.ca)
    assert.isTrue(ca.checkPrivateKey(crypto.createPrivateKey(authority.privateKey)))
  })

  it('should generate a certificate signed by the authority', function () {
    const pem = generateCertificate({
      authorityCert: authority.certificate,
      authorityKey: authority.privateKey,
      commonName: 'p4as.example.com',
      dnsNames: ['p4as.example.com', 'localhost']
    })
    const cert = new crypto.X509Certificate(pem.certificate)
    const ca = new crypto.X509Certificate(authority.certificate)
    assert.equal(cert.subject, 'CN=p4as.example.com')
    assert.equal(cert.issuer, ca.subject)
    assert.isFalse(cert.ca)
    assert.isTrue(cert.verify(ca.publicKey))
    assert.isTrue(cert.checkIssued(ca))
    assert.equal(cert.subjectAltName, 'DNS:p4as.example.com, DNS:localhost')
    assert.equal(cert.checkHost('p4as.example.com'), 'p4as.example.com')
    assert.isTrue(cert.checkPrivateKey(crypto.createPrivateKey(pem.privateKey)))
  })

  it('should take the issuer from the authority, not a fixed name', function () {
    const other = generateAuthority({ commonName: 'SomeOtherAuthority' })
    const pem = generateCertificate({
      authorityCert: other.certificate,
      authorityKey: other.privateKey,
      commonName: 'host'
    })
    const cert = new crypto.X509Certificate(pem.certificate)
    assert.equal(cert.issuer, 'CN=SomeOtherAuthority')
  })

  it('should be valid for the default number of years', function () {
    const pem = generateCertificate({
      authorityCert: authority.certificate,
      authorityKey: authority.privateKey,
      commonName: 'host'
    })
    const cert = new crypto.X509Certificate(pem.certificate)
    const from = new Date(cert.validFrom)
    const to = new Date(cert.validTo)
    assert.isAtMost(from.getTime(), Date.now())
    assert.equal(to.getUTCFullYear() - from.getUTCFullYear(), DEFAULT_VALIDITY_YEARS)
  })

  it('should create a new key pair every time', function () {
    const options = {
      authorityCert: authority.certificate,
      authorityKey: authority.privateKey,
      commonName: 'host'
    }
    const first = generateCertificate(options)
    const second = generateCertificate(options)
    assert.notEqual(first.privateKey, second.privateKey)
    // and none of them is one of the sample keys shipped with P4AS (HAS-754)
    assert.isFalse(isSampleKeyPem(first.certificate, { leafOnly: true }))
    assert.isFalse(isSampleKeyPem(first.privateKey))
  })

  it('should give the fingerprint that CLIENT_CERT_FP expects', function () {
    const pem = generateCertificate({
      authorityCert: authority.certificate,
      authorityKey: authority.privateKey,
      commonName: 'client'
    })
    // IsClientAuthorized compares CLIENT_CERT_FP to fingerprint256
    const cert = new crypto.X509Certificate(pem.certificate)
    assert.equal(pem.fingerprint, cert.fingerprint256)
  })

  it('should sign with the sample authority shipped with P4AS', function () {
    // the installers sign the per-install certificate with certs/ca.key
    const pem = generateCertificate({
      authorityCert: fs.readFileSync('certs/ca.crt', 'utf8'),
      authorityKey: fs.readFileSync('certs/ca.key', 'utf8'),
      commonName: 'host'
    })
    const cert = new crypto.X509Certificate(pem.certificate)
    const ca = new crypto.X509Certificate(fs.readFileSync('certs/ca.crt'))
    assert.isTrue(cert.checkIssued(ca))
    assert.isTrue(cert.verify(ca.publicKey))
    assert.isFalse(isSampleKeyPem(pem.certificate, { leafOnly: true }))
  })

  it('should write the private key readable only by its owner', async function () {
    if (process.platform === 'win32') {
      this.skip()
    }
    const certfile = path.join(tmpdir, 'new.crt')
    const keyfile = path.join(tmpdir, 'new.key')
    await writeKeyPair(authority, certfile, keyfile)
    assert.equal(fs.statSync(keyfile).mode & 0o777, 0o600)
    assert.equal(fs.readFileSync(certfile, 'utf8'), authority.certificate)
    assert.equal(fs.readFileSync(keyfile, 'utf8'), authority.privateKey)
  })

  it('should restrict an existing key file when overwriting it', async function () {
    if (process.platform === 'win32') {
      this.skip()
    }
    const certfile = path.join(tmpdir, 'old.crt')
    const keyfile = path.join(tmpdir, 'old.key')
    fs.writeFileSync(keyfile, 'old', { mode: 0o644 })
    await writeKeyPair(authority, certfile, keyfile)
    assert.equal(fs.statSync(keyfile).mode & 0o777, 0o600)
    assert.equal(fs.readFileSync(keyfile, 'utf8'), authority.privateKey)
  })
})
