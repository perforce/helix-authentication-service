//
// Copyright 2026 Perforce Software
//
import * as assert from 'node:assert'
import * as crypto from 'node:crypto'
import * as fs from 'node:fs'
import { DEVELOPMENT_CERT_FINGERPRINTS } from 'helix-auth-svc/lib/constants.js'

// Settings that name the certificate the service presents as its own.
// CA_CERT_FILE is deliberately not checked: the loginhook extension ships a
// client certificate signed by the same development CA, so the two are paired
// through it by default, and changing that is a separate decision (HAS-750).
const CERT_SETTINGS = ['CERT_FILE', 'SAML_CERT_FILE']

/**
 * Find the settings that still name one of the sample development
 * certificates shipped in certs/, whose private keys are public (HAS-750).
 * The certificates are compared by fingerprint rather than by path, since a
 * replacement certificate is often written over certs/server.crt.
 *
 * @returns {Array<string>} names of the settings that use a development
 *     certificate, empty if there are none.
 */
export default ({ settingsRepository }) => {
  assert.ok(settingsRepository, 'settingsRepository must be defined')
  return () => {
    const found = []
    for (const name of CERT_SETTINGS) {
      const filename = settingsRepository.get(name)
      if (filename && isDevelopmentCert(filename)) {
        found.push(name)
      }
    }
    return found
  }
}

function isDevelopmentCert(filename) {
  try {
    // for a bundle, X509Certificate reads the first (leaf) certificate
    const cert = new crypto.X509Certificate(fs.readFileSync(filename))
    return DEVELOPMENT_CERT_FINGERPRINTS.includes(cert.fingerprint256)
  } catch {
    // a missing or unreadable file is reported when the server starts
    return false
  }
}
