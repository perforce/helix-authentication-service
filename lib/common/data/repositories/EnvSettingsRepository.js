//
// Copyright 2024 Perforce Software
//
import * as assert from 'node:assert'
import { SettingsRepository } from 'helix-auth-svc/lib/common/domain/repositories/SettingsRepository.js'
import { readFile } from 'helix-auth-svc/lib/common/data/repositories/BasicConfigRepository.js'
import { fileSettingsRead, renamedSettings } from 'helix-auth-svc/lib/constants.js'

//
// Implementation of the settings repository that uses values read from the
// configuration file, falling back to the process environment otherwise. The
// configuration file will either by named .env or config.toml which is read by
// the data source registered in the container.
//
// File-based settings (see fileSettingsRead) given in the process environment
// are read into their twin settings, as they are for the configuration file.
// The configuration file always wins: an environment variable is used only when
// the configuration file sets neither the file setting nor its twin.
//
class EnvSettingsRepository extends SettingsRepository {
  constructor({ configurationRepository }) {
    assert.ok(configurationRepository, 'env: configurationRepository is required')
    super()
    this._backingStore = configurationRepository
    this.reload()
  }

  // Return a Map-based iterator of all name/value pairs.
  entries() {
    return this._props.entries()
  }

  get(name) {
    assert.ok(name, 'env get: name must be defined')
    if (this._props.has(name)) {
      return this._props.get(name)
    }
    if (this._envFileValues.has(name)) {
      return this._envFileValues.get(name)
    }
    // fallback to reading directly from process environment to support a
    // container-based deployment that does not use a .env file
    return process.env[name]
  }

  getBool(name) {
    assert.ok(name, 'env getBool: name must be defined')
    return (/true/i).test(this.get(name))
  }

  getInt(name, fallback) {
    assert.ok(name, 'env getInt: name must be defined')
    return parseInt(this.get(name), 10) || fallback
  }

  has(name) {
    assert.ok(name, 'env has: name must be defined')
    return this._props.has(name) || this._envFileValues.has(name) || name in process.env
  }

  set(name, value) {
    assert.ok(name, 'env set: name must be defined')
    this._props.set(name, value)
  }

  reload() {
    this._envFileValues = new Map()
    try {
      this._props = this._backingStore.readSync()
      this._envFileValues = readEnvFileSettings(this._props)
      for (const [oldname, newname] of Object.entries(renamedSettings)) {
        const oldvalue = this.get(oldname)
        if (this.get(newname) === undefined && oldvalue !== undefined) {
          this.set(newname, oldvalue)
        }
      }
      // eslint-disable-next-line no-unused-vars
    } catch (err) {
      this._props = new Map()
    }
  }
}

// Read the files named by file-based settings in the process environment into
// their twin settings, skipping any that the configuration file sets. These are
// kept apart from the configuration file settings so that they are never
// written back to the configuration file.
function readEnvFileSettings(configured) {
  const values = new Map()
  for (const [filekey, valuekey] of Object.entries(fileSettingsRead)) {
    if (configured.has(filekey) || configured.has(valuekey) || !process.env[filekey]) {
      continue
    }
    const settings = new Map([[filekey, process.env[filekey]]])
    readFile(settings, filekey, valuekey)
    if (settings.has(valuekey)) {
      values.set(valuekey, settings.get(valuekey))
    }
  }
  return values
}

export { EnvSettingsRepository }
