//
// Copyright 2026 Perforce Software
//
import * as assert from 'node:assert'
import * as crypto from 'node:crypto'
import * as fs from 'node:fs'
import { SAMPLE_PUBLIC_KEY_HASHES } from 'helix-auth-svc/lib/constants.js'

// Settings naming a certificate or key that the service uses as its own. For
// a certificate bundle only the first (leaf) certificate identifies the
// service, the rest form its chain.
const IDENTITY_SETTINGS = ['CERT_FILE', 'KEY_FILE', 'SAML_CERT_FILE', 'SAML_KEY_FILE']

// Settings naming certificates that the service trusts, any of which may be
// one of the samples. The sample CA is still the default, since the loginhook
// extension ships a client certificate signed by it (HAS-750, HAS-754).
const TRUST_SETTINGS = ['CA_CERT_FILE']

/**
 * Find the settings that still name one of the sample development certificates
 * or keys shipped in certs/, whose private keys are public (HAS-750). Files are
 * compared by public key rather than by path or certificate, so a copy, a
 * renamed file, or a certificate reissued on a sample key is found as well
 * (HAS-754).
 *
 * @returns {Array<string>} names of the settings that use a sample key, empty
 *     if there are none.
 */
export default ({ settingsRepository }) => {
  assert.ok(settingsRepository, 'settingsRepository must be defined')
  return () => {
    const found = []
    for (const name of IDENTITY_SETTINGS) {
      const filename = settingsRepository.get(name)
      if (filename && isSampleKeyFile(filename, { leafOnly: true })) {
        found.push(name)
      }
    }
    for (const name of TRUST_SETTINGS) {
      const filename = settingsRepository.get(name)
      if (filename && isSampleKeyFile(filename)) {
        found.push(name)
      }
    }
    return found
  }
}

/**
 * Determine if the PEM file contains a certificate or key whose public key is
 * one of the sample development keys. Encrypted keys and non-PEM files cannot
 * be checked and are treated as not being samples; a missing or unreadable
 * file is reported elsewhere when it is used.
 *
 * @param {string} filename - path of the PEM file to check.
 * @param {Object} [options]
 * @param {boolean} [options.leafOnly] - check only the first PEM block.
 * @returns {boolean} true if the file holds a sample key.
 */
export function isSampleKeyFile(filename, { leafOnly = false } = {}) {
  let contents
  try {
    contents = fs.readFileSync(filename, 'utf8')
  } catch {
    return false
  }
  return isSampleKeyPem(contents, { leafOnly })
}

/**
 * Like isSampleKeyFile() but for PEM text already read from a file.
 *
 * @param {string} contents - PEM text, possibly with several blocks.
 * @param {Object} [options]
 * @param {boolean} [options.leafOnly] - check only the first PEM block.
 * @returns {boolean} true if the text holds a sample key.
 */
export function isSampleKeyPem(contents, { leafOnly = false } = {}) {
  const blocks = contents.match(/-----BEGIN [^-]+-----[\s\S]+?-----END [^-]+-----/g) || []
  for (const block of leafOnly ? blocks.slice(0, 1) : blocks) {
    const hash = publicKeyHash(block)
    if (hash && SAMPLE_PUBLIC_KEY_HASHES.includes(hash)) {
      return true
    }
  }
  return false
}

// SHA-256 of the DER-encoded public key in a certificate, public key, or
// unencrypted private key, or null if the block holds none of those.
function publicKeyHash(block) {
  try {
    const key = crypto.createPublicKey(block)
    const der = key.export({ type: 'spki', format: 'der' })
    return crypto.createHash('sha256').update(der).digest('hex')
  } catch {
    return null
  }
}
