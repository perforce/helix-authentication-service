//
// Copyright 2022 Perforce Software
//
import * as assert from 'node:assert'
import * as fs from 'node:fs'
import jwksClient from 'jwks-rsa'
import jwt from 'jsonwebtoken'
import { WebToken } from 'helix-auth-svc/lib/common/domain/entities/WebToken.js'

/**
 * Validate the given JSON Web Token based on the application settings.
 *
 * Any problem with the token itself (malformed, unknown key, bad signature,
 * wrong audience, expired, etc) is an authentication failure and results in
 * null, rather than an error, so that the caller can respond with 401 instead
 * of 500 (HAS-748).
 *
 * @param {String} token - base64-encoded JSON web token.
 * @return {Promise<Object|null>} web token payload, or null if not valid.
 * @throws {Error} if the settings are incomplete or the JWKS cannot be fetched.
 */
export default ({ settingsRepository, logger }) => {
  assert.ok(settingsRepository, 'settings repository must be defined')

  const invalid = (reason) => {
    logger?.debug('validate-token: rejecting web token: %s', reason)
    return null
  }

  return async (token) => {
    assert.ok(token, 'validate-token: token must be defined')
    const audience = settingsRepository.get('OAUTH_AUDIENCE')
    const issuer = settingsRepository.get('OAUTH_ISSUER')
    const algorithm = settingsRepository.get('OAUTH_ALGORITHM')
    const tenantId = settingsRepository.get('OAUTH_TENANT_ID')
    if (!algorithm) {
      // otherwise every token fails with 'invalid algorithm', which would be
      // indistinguishable from a bad token
      throw new Error('missing OAUTH_ALGORITHM setting')
    }
    let kid
    try {
      kid = settingsRepository.get('OAUTH_JWKS_KEYID') ?? WebToken.fromRaw(token).keyid
    } catch (err) {
      return invalid(err.message)
    }
    let signingKey
    try {
      signingKey = await getSigningKey(kid, settingsRepository)
    } catch (err) {
      if (err.name === 'SigningKeyNotFoundError') {
        return invalid(err.message)
      }
      throw err
    }
    if (!signingKey) {
      return invalid('no `kid` found in JWT header')
    }
    let payload
    try {
      const options = { algorithms: [algorithm], audience, issuer }
      payload = jwt.verify(token, signingKey, options)
    } catch (err) {
      // TokenExpiredError and NotBeforeError are subclasses
      if (err instanceof jwt.JsonWebTokenError) {
        return invalid(err.message)
      }
      throw err
    }
    if (tenantId && tenantId !== payload.tid) {
      return invalid('tid does not match tenant ID')
    }
    return payload
  }
}

// Attempt to find the JWT signing key via one of several means, returning
// null if a JWKS is configured but the token does not identify a key.
async function getSigningKey (kid, settings) {
  const signingKey = settings.get('OAUTH_SIGNING_KEY_FILE')
  if (signingKey) {
    return fs.readFileSync(signingKey, 'utf-8')
  }
  const jwksUri = settings.get('OAUTH_JWKS_URI')
  if (!jwksUri) {
    throw new Error('missing either OAUTH_JWKS_URI or OAUTH_SIGNING_KEY_FILE settings')
  }
  if (!kid) {
    return null
  }
  // the jwks-rsa library will cache the keys for 10 minutes by default
  const client = jwksClient({ jwksUri })
  const key = await client.getSigningKey(kid)
  return key.getPublicKey()
}
