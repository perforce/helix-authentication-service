//
// Copyright 2023 Perforce Software
//
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { assert } from 'chai'
import { after, afterEach, before, describe, it } from 'mocha'
import mute from 'mute'
import { BasicConfigRepository } from 'helix-auth-svc/lib/common/data/repositories/BasicConfigRepository.js'
import { EnvSettingsRepository } from 'helix-auth-svc/lib/common/data/repositories/EnvSettingsRepository.js'

describe('EnvSettingsRepository', function () {
  const source = {
    readSync() {
      const settings = new Map()
      settings.set('OAUTH_ISSUER', 'http://jwt.doc:3000/')
      return settings
    },
    supportsCollections() {
      return false
    }
  }
  const cfg = new BasicConfigRepository({ configSource: source })
  const sut = new EnvSettingsRepository({ configurationRepository: cfg })

  it('should return string or undefined from get()', function () {
    process.env['ESR_SETTING_VALUE'] = 'a_value'
    assert.equal(sut.get('ESR_SETTING_VALUE'), 'a_value')
    assert.isUndefined(sut.get('ESR_SETTING_UNDEFINED'))
    assert.equal(sut.get('OAUTH_ISSUER'), 'http://jwt.doc:3000/')
  })

  it('should return true or false from has()', function () {
    process.env['ESR_SETTING_VALUE'] = 'a_value'
    assert.isTrue(sut.has('ESR_SETTING_VALUE'))
    assert.isFalse(sut.has('NO_SUCH_SETTING_BY_THAT_NAME'))
    assert.isTrue(sut.has('OAUTH_ISSUER'))
  })

  it('should return true or false from getBool()', function () {
    process.env['ESR_SETTING_TRUE'] = 'true'
    process.env['ESR_SETTING_NONE'] = 'none'
    process.env['ESR_SETTING_FALSE'] = 'false'
    assert.isTrue(sut.getBool('ESR_SETTING_TRUE'))
    assert.isFalse(sut.getBool('ESR_SETTING_NONE'))
    assert.isFalse(sut.getBool('ESR_SETTING_FALSE'))
    assert.isFalse(sut.getBool('ESR_SETTING_UNDEFINED'))
  })

  it('should return value or fallback from getInt()', function () {
    process.env['ESR_SETTING_3000'] = '3000'
    assert.equal(sut.getInt('ESR_SETTING_3000', 100), 3000)
    assert.equal(sut.getInt('ESR_SETTING_NONE', 101), 101)
  })

  it('should allow changing values', function () {
    sut.set('ESR_TEST_BOOL', 'true')
    assert.isTrue(sut.getBool('ESR_TEST_BOOL'))
    sut.set('ESR_TEST_INT', '123')
    assert.equal(sut.get('ESR_TEST_INT'), '123')
    sut.set('ESR_TEST_STR', 'abc')
    assert.equal(sut.get('ESR_TEST_STR'), 'abc')
  })

  it('should shadow values in process environment', function () {
    process.env['ESR_SETTING_VALUE'] = 'a_value'
    assert.equal(sut.get('ESR_SETTING_VALUE'), 'a_value')
    sut.set('ESR_SETTING_VALUE', 'new_value')
    assert.equal(sut.get('ESR_SETTING_VALUE'), 'new_value')
  })

  it('should discard changes when reloading from file', function () {
    sut.set('ESR_LOCAL_VALUE', 'new_value')
    sut.set('ESR_LOCAL_TRUE', 'true')
    sut.set('ESR_LOCAL_3000', '3000')
    sut.reload()
    assert.isFalse(sut.has('ESR_LOCAL_VALUE'))
    assert.isFalse(sut.has('ESR_LOCAL_TRUE'))
    assert.isFalse(sut.has('ESR_LOCAL_3000'))
  })
})

// HAS-758: file-based settings given only in the process environment.
describe('EnvSettingsRepository file settings from environment', function () {
  const envNames = ['IDP_CONFIG_FILE', 'IDP_CONFIG', 'AUTH_PROVIDERS_FILE', 'SENTINEL_CONFIG_FILE']
  const idpConfig = "module.exports = { 'urn:example:sp': { acsUrl: 'https://sp.example/acs' } }"
  const sentinelConfig = "module.exports = { name: 'mymaster', sentinels: [] }"
  const providers = { providers: [{ label: 'Example', protocol: 'oidc', issuerUri: 'https://idp.example' }] }
  let tmpdir
  let idpFile
  let providersFile
  let sentinelFile

  function makeRepository(configured = new Map()) {
    const source = {
      readSync() {
        return new Map(configured)
      },
      supportsCollections() {
        return false
      }
    }
    const cfg = new BasicConfigRepository({ configSource: source })
    return new EnvSettingsRepository({ configurationRepository: cfg })
  }

  before(function () {
    tmpdir = fs.mkdtempSync(path.join(os.tmpdir(), 'has758-'))
    idpFile = path.join(tmpdir, 'idp.conf.cjs')
    fs.writeFileSync(idpFile, idpConfig + '\n')
    providersFile = path.join(tmpdir, 'providers.json')
    fs.writeFileSync(providersFile, JSON.stringify(providers))
    sentinelFile = path.join(tmpdir, 'sentinel.config.cjs')
    fs.writeFileSync(sentinelFile, sentinelConfig)
  })

  afterEach(function () {
    for (const name of envNames) {
      delete process.env[name]
    }
  })

  after(function () {
    fs.rmSync(tmpdir, { recursive: true, force: true })
  })

  it('should read IDP_CONFIG_FILE from the environment', function () {
    process.env['IDP_CONFIG_FILE'] = idpFile
    const sut = makeRepository()
    assert.isTrue(sut.has('IDP_CONFIG'))
    assert.equal(sut.get('IDP_CONFIG'), idpConfig)
  })

  it('should read and parse AUTH_PROVIDERS_FILE from the environment', function () {
    process.env['AUTH_PROVIDERS_FILE'] = providersFile
    const sut = makeRepository()
    assert.isTrue(sut.has('AUTH_PROVIDERS'))
    assert.deepEqual(sut.get('AUTH_PROVIDERS'), providers.providers)
  })

  it('should read SENTINEL_CONFIG_FILE from the environment', function () {
    process.env['SENTINEL_CONFIG_FILE'] = sentinelFile
    const sut = makeRepository()
    assert.isTrue(sut.has('SENTINEL_CONFIG'))
    assert.equal(sut.get('SENTINEL_CONFIG'), sentinelConfig)
  })

  it('should prefer a file setting in the configuration file', function () {
    const other = path.join(tmpdir, 'other.conf.cjs')
    fs.writeFileSync(other, 'module.exports = {}')
    process.env['IDP_CONFIG_FILE'] = idpFile
    const sut = makeRepository(new Map([['IDP_CONFIG_FILE', other]]))
    assert.equal(sut.get('IDP_CONFIG'), 'module.exports = {}')
  })

  it('should prefer a value in the configuration file', function () {
    process.env['IDP_CONFIG_FILE'] = idpFile
    const sut = makeRepository(new Map([['IDP_CONFIG', 'module.exports = {}']]))
    assert.equal(sut.get('IDP_CONFIG'), 'module.exports = {}')
  })

  it('should prefer the file over the value in the environment', function () {
    // matches the configuration file, in which the file setting wins
    process.env['IDP_CONFIG_FILE'] = idpFile
    process.env['IDP_CONFIG'] = 'module.exports = {}'
    const sut = makeRepository()
    assert.equal(sut.get('IDP_CONFIG'), idpConfig)
  })

  it('should ignore a missing file named in the environment', function () {
    process.env['IDP_CONFIG_FILE'] = path.join(tmpdir, 'no-such-file.cjs')
    let sut
    // Mute the expected missing-file diagnostic during construction.
    const unmute = mute(process.stderr)
    try {
      sut = makeRepository()
    } finally {
      unmute()
    }
    assert.isFalse(sut.has('IDP_CONFIG'))
    assert.isUndefined(sut.get('IDP_CONFIG'))
  })

  it('should not add environment values to the configuration', function () {
    process.env['IDP_CONFIG_FILE'] = idpFile
    const sut = makeRepository()
    const names = Array.from(sut.entries()).map(([name]) => name)
    assert.notInclude(names, 'IDP_CONFIG')
  })

  it('should read the file again on reload', function () {
    const changing = path.join(tmpdir, 'changing.conf.cjs')
    fs.writeFileSync(changing, 'module.exports = {}')
    process.env['IDP_CONFIG_FILE'] = changing
    const sut = makeRepository()
    assert.equal(sut.get('IDP_CONFIG'), 'module.exports = {}')
    fs.writeFileSync(changing, idpConfig)
    sut.reload()
    assert.equal(sut.get('IDP_CONFIG'), idpConfig)
  })
})
