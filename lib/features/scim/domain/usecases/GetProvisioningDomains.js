//
// Copyright 2024 Perforce Software
//
import * as assert from 'node:assert'
import * as fs from 'node:fs/promises'
import * as fsSync from 'node:fs'
import { DEFAULT_SECRET } from 'helix-auth-svc/lib/constants.js'

//
// Retrieve the list of configured user provisioning domains.
//
export default ({ settingsRepository }) => {
  assert.ok(settingsRepository, 'settingsRepository must be defined')
  return async () => {
    const bearerToken = await getBearerToken(settingsRepository)
    const provisioning = settingsRepository.get('PROVISIONING')
    // Prefer the PROVISIONING setting over classic BEARER_TOKEN as that has a
    // default value that will always be defined.
    if (provisioning) {
      if (provisioning.providers === undefined) {
        throw new Error('missing providers list in provisioning')
      }
      if (!Array.isArray(provisioning.providers)) {
        throw new Error('provisioning providers must be a list')
      }
      const domains = new Set()
      const tokens = new Set()
      const enabled = []
      for (const provider of provisioning.providers) {
        // read file-based tokens
        if (provider.bearerTokenFile) {
          provider.bearerToken = await fs.readFile(provider.bearerTokenFile, 'utf-8')
          delete provider.bearerTokenFile
        }
        if (provider.bearerToken === undefined) {
          throw new Error(`provider ${provider} missing bearer token`)
        }
        if (provider.domain === undefined) {
          throw new Error(`provider ${provider} missing domain`)
        }
        if (provider.domain.match(/^\w+$/) === null) {
          throw new Error(`provider ${provider.domain} must be alphanumeric`)
        }
        if (domains.has(provider.domain)) {
          throw new Error(`domain ${provider.domain} already exists`)
        }
        domains.add(provider.domain)
        // Never trust the well-known default as a real credential, the same as
        // the classic BEARER_TOKEN setting; the provider is left out, so its
        // domain cannot be provisioned (HAS-743).
        if (isDefaultSecret(provider.bearerToken)) {
          continue
        }
        if (tokens.has(provider.bearerToken)) {
          throw new Error('multiple providers using the same token')
        }
        tokens.add(provider.bearerToken)
        enabled.push(provider)
      }
      return enabled
    } else if (bearerToken) {
      return [{ bearerToken }]
    }
    return []
  }
}

async function getBearerToken(settings) {
  const resolved = await resolveBearerToken(settings)
  // The well-known default value is public (it ships in example.env/toml and
  // has appeared in documentation), so it must never be trusted as a real
  // credential -- treat it the same as unconfigured (HAS-711).
  if (isDefaultSecret(resolved)) {
    return undefined
  }
  return resolved
}

function isDefaultSecret(token) {
  return typeof token === 'string' && token.trim() === DEFAULT_SECRET
}

async function resolveBearerToken(settings) {
  if (settings.has('BEARER_TOKEN_FILE')) {
    const filename = settings.get('BEARER_TOKEN_FILE')
    return (await fs.readFile(filename, 'utf-8')).trim()
  }
  const tokenValue = settings.get('BEARER_TOKEN')
  if (tokenValue) {
    // bizarrely, fs.stat() does not have options
    const tokenFile = fsSync.statSync(tokenValue, { throwIfNoEntry: false })
    if (tokenFile && tokenFile.isFile()) {
      return (await fs.readFile(tokenValue, 'utf-8')).trim()
    }
  }
  return tokenValue
}
