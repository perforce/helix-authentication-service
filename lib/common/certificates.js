//
// Copyright 2026 Perforce Software
//
import * as crypto from 'node:crypto'
import * as fs from 'node:fs/promises'
import forge from 'node-forge'

// Certificates last long enough that a self-managed installation is not
// surprised by an expiry, yet not indefinitely (HAS-754).
export const DEFAULT_VALIDITY_YEARS = 5

const KEY_BITS = 4096

function newCertificate(publicKey, years) {
  const cert = forge.pki.createCertificate()
  cert.publicKey = publicKey
  // a positive serial number, as a leading 1 bit would make it negative
  cert.serialNumber = '00' + forge.util.bytesToHex(forge.random.getBytesSync(16))
  cert.validity.notBefore = new Date()
  cert.validity.notAfter = new Date()
  cert.validity.notAfter.setFullYear(cert.validity.notBefore.getFullYear() + years)
  return cert
}

function toPem(keys, cert) {
  const rsaPrivateKey = forge.pki.privateKeyToAsn1(keys.privateKey)
  const privateKeyInfo = forge.pki.wrapRsaPrivateKey(rsaPrivateKey)
  return {
    certificate: forge.pki.certificateToPem(cert),
    privateKey: forge.pki.privateKeyInfoToPem(privateKeyInfo)
  }
}

/**
 * Generate a self-signed certificate authority.
 *
 * @param {Object} options
 * @param {string} [options.commonName] subject common name.
 * @param {number} [options.years] validity period in years.
 * @returns {{certificate: string, privateKey: string}} PEM-encoded pair.
 */
export function generateAuthority({ commonName = 'FakeAuthority', years = DEFAULT_VALIDITY_YEARS } = {}) {
  const keys = forge.pki.rsa.generateKeyPair(KEY_BITS)
  const cert = newCertificate(keys.publicKey, years)
  const attrs = [{ name: 'commonName', value: commonName }]
  cert.setSubject(attrs)
  cert.setIssuer(attrs)
  cert.setExtensions([
    { name: 'basicConstraints', cA: true },
    { name: 'keyUsage', keyCertSign: true, cRLSign: true }
  ])
  cert.sign(keys.privateKey, forge.md.sha256.create())
  return toPem(keys, cert)
}

/**
 * Generate a certificate with a new key pair, signed by the given authority.
 *
 * @param {Object} options
 * @param {string} options.authorityCert PEM-encoded certificate of the issuer.
 * @param {string} options.authorityKey PEM-encoded private key of the issuer.
 * @param {string} options.commonName subject common name.
 * @param {Array<string>} [options.dnsNames] subject alternative DNS names.
 * @param {number} [options.years] validity period in years.
 * @returns {{certificate: string, privateKey: string, fingerprint: string}}
 *   PEM-encoded pair, and the SHA-256 fingerprint of the certificate, which
 *   is the form that CLIENT_CERT_FP expects.
 */
export function generateCertificate({
  authorityCert,
  authorityKey,
  commonName,
  dnsNames = [],
  years = DEFAULT_VALIDITY_YEARS
}) {
  const issuerCert = forge.pki.certificateFromPem(authorityCert)
  const issuerKey = forge.pki.privateKeyFromPem(authorityKey)
  const keys = forge.pki.rsa.generateKeyPair(KEY_BITS)
  const cert = newCertificate(keys.publicKey, years)
  cert.setSubject([{ name: 'commonName', value: commonName }])
  // the issuer must match the subject of the authority for chain validation
  cert.setIssuer(issuerCert.subject.attributes)
  const extensions = [{ name: 'basicConstraints', cA: false }]
  if (dnsNames.length > 0) {
    extensions.push({
      name: 'subjectAltName',
      altNames: dnsNames.map((value) => ({ type: 2, value }))
    })
  }
  cert.setExtensions(extensions)
  cert.sign(issuerKey, forge.md.sha256.create())
  const pem = toPem(keys, cert)
  return {
    ...pem,
    fingerprint: new crypto.X509Certificate(pem.certificate).fingerprint256
  }
}

/**
 * Write the certificate and private key to the named files, the key readable
 * only by its owner, even if the file already existed.
 *
 * @param {{certificate: string, privateKey: string}} pem PEM-encoded pair.
 * @param {string} certfile path for the certificate.
 * @param {string} keyfile path for the private key.
 */
export async function writeKeyPair(pem, certfile, keyfile) {
  await fs.writeFile(keyfile, pem.privateKey, { mode: 0o600 })
  // the mode given to writeFile applies only when the file is created
  await fs.chmod(keyfile, 0o600)
  await fs.writeFile(certfile, pem.certificate)
}
