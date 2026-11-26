//
// Copyright 2023 Perforce Software
//
import * as assert from 'node:assert'
import * as fs from 'node:fs'
import { createClient, createSentinel } from 'redis'
import { KeyValueConnector } from 'helix-auth-svc/lib/features/login/domain/connectors/KeyValueConnector.js'

//
// Implementation of the Redis connector.
//
class RedisConnector extends KeyValueConnector {
  //
  // The optional connectTimeout (in milliseconds) overrides the node-redis
  // default of 5 seconds for establishing a connection. It is not a
  // configuration setting; it exists so that tests running against slow
  // containers can allow more time than the client library would otherwise.
  //
  constructor ({ redisSentinel, settingsRepository, loadAuthorityCerts, connectTimeout }) {
    assert.ok(redisSentinel, 'redis: redisSentinel must be defined')
    assert.ok(settingsRepository, 'redis: settingsRepository must be defined')
    assert.ok(loadAuthorityCerts, 'redis: loadAuthorityCerts must be defined')
    super()
    const url = settingsRepository.get('REDIS_URL')
    if (url) {
      this._client = buildUrlClient(url, settingsRepository, loadAuthorityCerts, connectTimeout)
      this._client.on('error', (err) => {
        console.error(err)
      })
      // Unlike ioredis, node-redis clients do not connect automatically on
      // the first command. Commands issued before connect() resolves are
      // queued (as long as connect() has already been invoked), so it is
      // safe not to await this here (HAS-652).
      this.ready = this._client.connect().catch((err) => {
        console.error(err)
      })
    } else {
      // Resolving the Sentinel configuration is inherently asynchronous (it
      // may need to dynamically import() the SENTINEL_CONFIG module and read
      // TLS cert files), so unlike the REDIS_URL branch above, the real
      // client cannot be constructed synchronously here. `ready` resolves
      // once the client exists and is connected; container.js awaits it
      // before handing this connector out to any consumer, so client() is
      // never called before it is actually ready (HAS-706).
      //
      // Only a failure of connect() (after the client object already exists)
      // is caught and logged here, matching the REDIS_URL branch's behavior
      // above -- a failure to resolve the config itself (e.g. a malformed
      // SENTINEL_CONFIG) must NOT be swallowed here, since that leaves
      // this._client permanently undefined; letting it reject `ready`
      // instead ensures callers awaiting it actually find out client() will
      // never work, rather than being told it's "ready" when it is not.
      this.ready = redisSentinel().then((config) => {
        this._client = createSentinel(buildSentinelOptions(config, connectTimeout))
        this._client.on('error', (err) => {
          console.error(err)
        })
        return this._client.connect().catch((err) => {
          console.error(err)
        })
      })
    }
  }

  client () {
    return this._client
  }

  set (key, value) {
    assert.ok(key, 'redcon-set: key must be defined')
    assert.ok(value, 'redcon-set: value must be defined')
    this._client.set(key, value)
  }

  async get (key) {
    assert.ok(key, 'redcon-get: key must be defined')
    return this._client.get(key)
  }

  async take (key) {
    assert.ok(key, 'redcon-take: key must be defined')
    // Get and delete atomically so that concurrent callers, possibly on
    // other instances, cannot both receive the value (HAS-736).
    if (!this._noGetDel) {
      try {
        return await this._client.getDel(key)
      } catch (err) {
        // GETDEL requires Redis 6.2 or later; fall back to a transaction
        if (!/unknown command/i.test(err.message)) {
          throw err
        }
        this._noGetDel = true
      }
    }
    const [reply] = await this._client.multi().get(key).del(key).exec()
    return reply
  }
}

// Build the TLS options object used for a 'rediss://' connection, extracted
// from createRedisClient() for direct unit testing (HAS-681).
function buildRedisTlsOptions (settingsRepository, loadAuthorityCerts) {
  const redisCert = settingsRepository.get('REDIS_CERT_FILE')
  const redisKey = settingsRepository.get('REDIS_KEY_FILE')
  return {
    // Defaults to false (today's behavior) since customers overwhelmingly do
    // not have a properly signed certificate for their internal Redis
    // server; admins that do can opt in (HAS-681).
    rejectUnauthorized: settingsRepository.getBool('REDIS_REJECT_UNAUTHORIZED'),
    ca: loadAuthorityCerts(),
    cert: fs.readFileSync(redisCert),
    key: fs.readFileSync(redisKey)
  }
}

// Translate the ioredis-shaped Sentinel configuration -- the documented,
// customer-facing SENTINEL_CONFIG/sentinel.config.cjs format, which remains
// unchanged by this switch to node-redis -- into node-redis's createSentinel()
// option shape. The two are structurally unrelated (sentinels/tls/sentinelTLS
// vs. sentinelRootNodes/nodeClientOptions/sentinelClientOptions), so this
// mapping is required rather than a simple pass-through (HAS-652).
function buildSentinelOptions (sentinelConfig, connectTimeout) {
  const options = {
    name: sentinelConfig.name,
    sentinelRootNodes: sentinelConfig.sentinels
  }
  const nodeClientOptions = {}
  if (sentinelConfig.password) {
    nodeClientOptions.password = sentinelConfig.password
  }
  if (sentinelConfig.tls) {
    nodeClientOptions.socket = {
      tls: true,
      ca: sentinelConfig.tls.ca,
      cert: sentinelConfig.tls.cert,
      key: sentinelConfig.tls.key,
      rejectUnauthorized: sentinelConfig.tls.rejectUnauthorized
    }
  }
  if (connectTimeout !== undefined) {
    nodeClientOptions.socket = { ...nodeClientOptions.socket, connectTimeout }
  }
  if (Object.keys(nodeClientOptions).length > 0) {
    options.nodeClientOptions = nodeClientOptions
  }
  const sentinelClientOptions = {}
  if (sentinelConfig.sentinelPassword) {
    sentinelClientOptions.password = sentinelConfig.sentinelPassword
  }
  if (sentinelConfig.enableTLSForSentinelMode && sentinelConfig.sentinelTLS) {
    sentinelClientOptions.socket = {
      tls: true,
      ca: sentinelConfig.sentinelTLS.ca,
      cert: sentinelConfig.sentinelTLS.cert,
      key: sentinelConfig.sentinelTLS.key,
      rejectUnauthorized: sentinelConfig.sentinelTLS.rejectUnauthorized
    }
  }
  if (connectTimeout !== undefined) {
    sentinelClientOptions.socket = { ...sentinelClientOptions.socket, connectTimeout }
  }
  if (Object.keys(sentinelClientOptions).length > 0) {
    options.sentinelClientOptions = sentinelClientOptions
  }
  return options
}

function buildUrlClient (url, settingsRepository, loadAuthorityCerts, connectTimeout) {
  const options = { url }
  if (url.startsWith('rediss://')) {
    options.socket = { tls: true, ...buildRedisTlsOptions(settingsRepository, loadAuthorityCerts) }
  }
  if (connectTimeout !== undefined) {
    options.socket = { ...options.socket, connectTimeout }
  }
  return createClient(options)
}

export { RedisConnector, buildRedisTlsOptions, buildSentinelOptions }
