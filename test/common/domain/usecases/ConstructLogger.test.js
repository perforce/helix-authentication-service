//
// Copyright 2023 Perforce Software
//
import { AssertionError } from 'node:assert'
import { assert } from 'chai'
import { beforeEach, describe, it } from 'mocha'
import { MapSettingsRepository } from 'helix-auth-svc/lib/common/data/repositories/MapSettingsRepository.js'
import ConstructLogger from 'helix-auth-svc/lib/common/domain/usecases/ConstructLogger.js'

describe('ConstructLogger use case', function () {
  const settingsRepository = new MapSettingsRepository()

  beforeEach(function () {
    settingsRepository.clear()
  })

  it('should raise an error for invalid input', function () {
    assert.throws(() => ConstructLogger({ settingsRepository: null }), AssertionError)
  })

  it('should successfully construct a default logger', async function () {
    const sut = ConstructLogger({ settingsRepository })
    const logger = await sut()
    assert.isDefined(logger)
    assert.equal(logger.level, 'info')
    assert.isFalse(logger.exitOnError)
  })

  it('should successfully construct a "none" logger', async function () {
    settingsRepository.set('LOGGING', 'none')
    const sut = ConstructLogger({ settingsRepository })
    const logger = await sut()
    assert.isDefined(logger)
    assert.equal(logger.level, 'error')
    assert.isFalse(logger.exitOnError)
  })

  it('should successfully construct a "DEBUG" logger', async function () {
    settingsRepository.set('DEBUG', 'true')
    const sut = ConstructLogger({ settingsRepository })
    const logger = await sut()
    assert.isDefined(logger)
    assert.equal(logger.level, 'debug')
    assert.isFalse(logger.exitOnError)
  })

  it('should successfully construct a file/warn logger from text', async function () {
    settingsRepository.set('LOGGING', `// commment
module.exports = {
  level: 'warn',
  transport: 'file',
  file: {
    filename: 'auth-svc.log',
    maxsize: 1048576,
    maxfiles: 4
  }
}
`)
    const sut = ConstructLogger({ settingsRepository })
    const logger = await sut()
    assert.isDefined(logger)
    assert.equal(logger.level, 'warn')
    assert.isFalse(logger.exitOnError)
  })

  it('should successfully construct a file/warn logger from object', async function () {
    settingsRepository.set('LOGGING', {
      level: 'warn',
      transport: 'file',
      file: {
        filename: 'auth-svc.log',
        maxsize: 1048576,
        maxfiles: 4
      }
    })
    const sut = ConstructLogger({ settingsRepository })
    const logger = await sut()
    assert.isDefined(logger)
    assert.equal(logger.level, 'warn')
    assert.isFalse(logger.exitOnError)
  })

  it('should return a silent logger for missing section', async function () {
    settingsRepository.set('LOGGING', `// commment
module.exports = {
  level: 'warn',
  transport: 'file',
  file: {
    filename: 'auth-svc.log',
    maxsize: 1048576,
    maxfiles: 4
  }
}
`)
    const sut = ConstructLogger({ settingsRepository })
    const logger = await sut('scim')
    assert.isDefined(logger)
    assert.equal(logger.level, 'error')
    assert.isTrue(logger.silent)
  })

  it('should construct logger from a named sub-section', async function () {
    settingsRepository.set('LOGGING', {
      level: 'warn',
      transport: 'console',
      scim: {
        level: 'info',
        transport: 'file',
        file: {
          filename: 'provisioning.log',
          format: 'json',
          maxsize: 1048576,
          maxfiles: 4
        },
      }
    })
    const sut = ConstructLogger({ settingsRepository })
    const logger = await sut('scim')
    assert.isDefined(logger)
    assert.equal(logger.level, 'info')
    assert.isFalse(logger.exitOnError)
  })

  it('should not evaluate LOGGING as JavaScript (HAS-731)', async function () {
    delete globalThis.has731logging
    settingsRepository.set('LOGGING', `module.exports = (() => { globalThis.has731logging = true; return { level: 'warn', transport: 'console' } })()`)
    const sut = ConstructLogger({ settingsRepository })
    // capture the expected parse failure so it does not clutter the test output
    const originalError = console.error
    const errors = []
    console.error = (...args) => errors.push(args)
    let logger
    try {
      logger = await sut()
    } finally {
      console.error = originalError
    }
    assert.lengthOf(errors, 1)
    assert.equal(errors[0][0], 'error creating logger:')
    // the invalid configuration falls back to the default logger
    assert.isDefined(logger)
    assert.equal(logger.level, 'info')
    assert.isUndefined(globalThis.has731logging)
  })
})
