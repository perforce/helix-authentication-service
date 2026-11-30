//
// Copyright 2023 Perforce Software
//
import * as assert from 'node:assert'
import jwt from 'jsonwebtoken'
import { WebToken } from 'helix-auth-svc/lib/common/domain/entities/WebToken.js'

/**
 * Validate the given JSON Web Token based on the application settings.
 *
 * Any problem with the token itself (malformed, missing or invalid audience,
 * bad signature, expired, etc) is an authentication failure and results in
 * null, rather than an error, so that the caller can respond with 401 instead
 * of 500 (HAS-748).
 *
 * @param {String} token - base64-encoded JSON web token.
 * @return {Promise<Object|null>} web token payload, or null if not valid.
 * @throws {Error} if the token repository fails.
 */
export default ({ tokenRepository, settingsRepository, logger }) => {
  assert.ok(tokenRepository, 'verify: token repository must be defined')
  assert.ok(settingsRepository, 'verify: settings repository must be defined')

  const invalid = (reason) => {
    logger?.debug('verify: rejecting web token: %s', reason)
    return null
  }

  return async (token) => {
    assert.ok(token, 'verify: token must be defined')
    let webToken
    try {
      webToken = WebToken.fromRaw(token)
    } catch (err) {
      return invalid(err.message)
    }
    if (!webToken.audience) {
      return invalid('missing aud property in token')
    }
    // The token has not been verified yet, so the audience could be anything;
    // an object would be treated as a query operator by the token repository,
    // enabling a ReDoS via $regex (HAS-732).
    if (typeof webToken.audience !== 'string') {
      return invalid('invalid aud property in token')
    }
    // a repository failure is a genuine server error, let it propagate
    const secret = await tokenRepository.get(webToken.audience)
    if (!secret) {
      return invalid('unknown audience')
    }
    const issuer = settingsRepository.get('SVC_BASE_URI') || 'https://localhost:3000'
    const options = { algorithms: ['HS256'], audience: webToken.audience, issuer }
    try {
      return jwt.verify(token, secret, options)
    } catch (err) {
      return invalid(err.message)
    }
  }
}
