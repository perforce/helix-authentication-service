//
// Copyright 2024 Perforce Software
//
import * as fs from 'node:fs'
import {
  asClass,
  asFunction,
  asValue,
  createContainer,
  InjectionMode,
  Lifetime
} from 'awilix'

//
// Use dependency injection (inversion of control) to register many of the
// things that our application will need. Especially helpful for separating
// concerns to make unit testing feasible.
//
// awilix is particularly nice in that it always passes the registered values as
// an object to the registered constructors/functions. The functions then use
// destructuring to extract the desired values. For instance, the FindRequest
// use case expects a valued named 'requestRepository', which is registered in
// the cradle with exactly that name.
//

import { DefaultsEnvRepository } from 'helix-auth-svc/lib/common/data/repositories/DefaultsEnvRepository.js'
import { BasicConfigRepository } from 'helix-auth-svc/lib/common/data/repositories/BasicConfigRepository.js'
import { EnvSettingsRepository } from 'helix-auth-svc/lib/common/data/repositories/EnvSettingsRepository.js'
import { MapSettingsRepository } from 'helix-auth-svc/lib/common/data/repositories/MapSettingsRepository.js'
import { MergedSettingsRepository } from 'helix-auth-svc/lib/common/data/repositories/MergedSettingsRepository.js'
import { DotenvSource } from 'helix-auth-svc/lib/common/data/sources/DotenvSource.js'
import { TomlSource } from 'helix-auth-svc/lib/common/data/sources/TomlSource.js'
import ConstructLogger from 'helix-auth-svc/lib/common/domain/usecases/ConstructLogger.js'
import FindDevelopmentCerts from 'helix-auth-svc/lib/common/domain/usecases/FindDevelopmentCerts.js'
import GetSessionSecret from 'helix-auth-svc/lib/common/domain/usecases/GetSessionSecret.js'
import HashPassword from 'helix-auth-svc/lib/common/domain/usecases/HashPassword.js'
import IsClientAuthorized from 'helix-auth-svc/lib/common/domain/usecases/IsClientAuthorized.js'
import IsReady from 'helix-auth-svc/lib/common/domain/usecases/IsReady.js'
import LoadAuthorityCerts from 'helix-auth-svc/lib/common/domain/usecases/LoadAuthorityCerts.js'
import VerifyPassword from 'helix-auth-svc/lib/common/domain/usecases/VerifyPassword.js'
import { EnvCredentialsRepository } from 'helix-auth-svc/lib/features/admin/data/repositories/EnvCredentialsRepository.js'
import { HelixCredentialsRepository } from 'helix-auth-svc/lib/features/admin/data/repositories/HelixCredentialsRepository.js'
import { InMemoryTokenRepository } from 'helix-auth-svc/lib/features/admin/data/repositories/InMemoryTokenRepository.js'
import AddAuthProvider from 'helix-auth-svc/lib/features/admin/domain/usecases/AddAuthProvider.js'
import ConvertFromProviders from 'helix-auth-svc/lib/features/admin/domain/usecases/ConvertFromProviders.js'
import DeleteAuthProvider from 'helix-auth-svc/lib/features/admin/domain/usecases/DeleteAuthProvider.js'
import DeleteWebToken from 'helix-auth-svc/lib/features/admin/domain/usecases/DeleteWebToken.js'
import CleanAuthProviders from 'helix-auth-svc/lib/features/admin/domain/usecases/CleanAuthProviders.js'
import ReadConfiguration from 'helix-auth-svc/lib/features/admin/domain/usecases/ReadConfiguration.js'
import RegisterWebToken from 'helix-auth-svc/lib/features/admin/domain/usecases/RegisterWebToken.js'
import ValidateAuthProvider from 'helix-auth-svc/lib/features/admin/domain/usecases/ValidateAuthProvider.js'
import ValidateCredentials from 'helix-auth-svc/lib/features/admin/domain/usecases/ValidateCredentials.js'
import VerifyWebToken from 'helix-auth-svc/lib/features/admin/domain/usecases/VerifyWebToken.js'
import WriteConfiguration from 'helix-auth-svc/lib/features/admin/domain/usecases/WriteConfiguration.js'
import { DummyRedisConnector } from 'helix-auth-svc/lib/features/login/data/connectors/DummyRedisConnector.js'
import RedisSentinel from 'helix-auth-svc/lib/features/login/data/connectors/RedisSentinel.js'
import { RedisConnector } from 'helix-auth-svc/lib/features/login/data/connectors/RedisConnector.js'
import { RedisRequestRepository } from 'helix-auth-svc/lib/features/login/data/repositories/RedisRequestRepository.js'
import { RedisAssertionRepository } from 'helix-auth-svc/lib/features/login/data/repositories/RedisAssertionRepository.js'
import { RedisUserRepository } from 'helix-auth-svc/lib/features/login/data/repositories/RedisUserRepository.js'
import { InMemoryRequestRepository } from 'helix-auth-svc/lib/features/login/data/repositories/InMemoryRequestRepository.js'
import { InMemoryAssertionRepository } from 'helix-auth-svc/lib/features/login/data/repositories/InMemoryAssertionRepository.js'
import { InMemoryUserRepository } from 'helix-auth-svc/lib/features/login/data/repositories/InMemoryUserRepository.js'
import AssignNameIdentifier from 'helix-auth-svc/lib/features/login/domain/usecases/AssignNameIdentifier.js'
import DecodeSamlMessage from 'helix-auth-svc/lib/features/login/domain/usecases/DecodeSamlMessage.js'
import FetchSamlMetadata from 'helix-auth-svc/lib/features/login/domain/usecases/FetchSamlMetadata.js'
import GenerateLoginUrl from 'helix-auth-svc/lib/features/login/domain/usecases/GenerateLoginUrl.js'
import GenerateSamlResponse from 'helix-auth-svc/lib/features/login/domain/usecases/GenerateSamlResponse.js'
import GetAuthProviders from 'helix-auth-svc/lib/features/login/domain/usecases/GetAuthProviders.js'
import GetSamlAuthnContext from 'helix-auth-svc/lib/features/login/domain/usecases/GetSamlAuthnContext.js'
import GetSamlConfiguration from 'helix-auth-svc/lib/features/login/domain/usecases/GetSamlConfiguration.js'
import GroomKeyFile from 'helix-auth-svc/lib/features/login/domain/usecases/GroomKeyFile.js'
import ParseSamlRequest from 'helix-auth-svc/lib/features/login/domain/usecases/ParseSamlRequest.js'
import ReceiveUserProfile from 'helix-auth-svc/lib/features/login/domain/usecases/ReceiveUserProfile.js'
import FindRequest from 'helix-auth-svc/lib/features/login/domain/usecases/FindRequest.js'
import FindUserProfile from 'helix-auth-svc/lib/features/login/domain/usecases/FindUserProfile.js'
import GenerateFormAction from 'helix-auth-svc/lib/features/login/domain/usecases/GenerateFormAction.js'
import GetIdPConfiguration from 'helix-auth-svc/lib/features/login/domain/usecases/GetIdPConfiguration.js'
import StartRequest from 'helix-auth-svc/lib/features/login/domain/usecases/StartRequest.js'
import TidyAuthProviders from 'helix-auth-svc/lib/features/login/domain/usecases/TidyAuthProviders.js'
import ValidateSamlRequest from 'helix-auth-svc/lib/features/login/domain/usecases/ValidateSamlRequest.js'
import ValidateSamlResponse from 'helix-auth-svc/lib/features/login/domain/usecases/ValidateSamlResponse.js'
import ValidateSwarmConfig from 'helix-auth-svc/lib/features/login/domain/usecases/ValidateSwarmConfig.js'
import ValidateWebToken from 'helix-auth-svc/lib/features/login/domain/usecases/ValidateWebToken.js'
import { HelixEntityRepository } from 'helix-auth-svc/lib/features/scim/data/repositories/HelixEntityRepository.js'
import { InMemoryEntityRepository } from 'helix-auth-svc/lib/features/scim/data/repositories/InMemoryEntityRepository.js'
import AddUser from 'helix-auth-svc/lib/features/scim/domain/usecases/AddUser.js'
import UpdateUser from 'helix-auth-svc/lib/features/scim/domain/usecases/UpdateUser.js'
import GetDomainLeader from 'helix-auth-svc/lib/features/scim/domain/usecases/GetDomainLeader.js'
import GetDomainMembers from 'helix-auth-svc/lib/features/scim/domain/usecases/GetDomainMembers.js'
import GetProvisioningDomains from 'helix-auth-svc/lib/features/scim/domain/usecases/GetProvisioningDomains.js'
import GetProvisioningServers from 'helix-auth-svc/lib/features/scim/domain/usecases/GetProvisioningServers.js'
import GetUser from 'helix-auth-svc/lib/features/scim/domain/usecases/GetUser.js'
import GetUsers from 'helix-auth-svc/lib/features/scim/domain/usecases/GetUsers.js'
import PatchUser from 'helix-auth-svc/lib/features/scim/domain/usecases/PatchUser.js'
import RemoveUser from 'helix-auth-svc/lib/features/scim/domain/usecases/RemoveUser.js'
import AddGroup from 'helix-auth-svc/lib/features/scim/domain/usecases/AddGroup.js'
import GetGroup from 'helix-auth-svc/lib/features/scim/domain/usecases/GetGroup.js'
import GetGroups from 'helix-auth-svc/lib/features/scim/domain/usecases/GetGroups.js'
import PatchGroup from 'helix-auth-svc/lib/features/scim/domain/usecases/PatchGroup.js'
import UpdateGroup from 'helix-auth-svc/lib/features/scim/domain/usecases/UpdateGroup.js'
import RemoveGroup from 'helix-auth-svc/lib/features/scim/domain/usecases/RemoveGroup.js'
import { ReadWriteLock } from 'helix-auth-svc/lib/locking.js'

// create the injection container
const container = createContainer({
  injectionMode: InjectionMode.PROXY
})

container.register({
  // register the data repositories as classes
  configurationRepository: asClass(BasicConfigRepository),
  // defaultsRepository should live forever to avoid reloading on every resolve
  defaultsRepository: asClass(DefaultsEnvRepository, { lifetime: Lifetime.SINGLETON }),
  // configuredRepository needs to live forever so it won't reload on every resolve
  configuredRepository: asClass(EnvSettingsRepository, { lifetime: Lifetime.SINGLETON }),
  settingsRepository: asClass(MergedSettingsRepository),
  // temporaryRepository needs to live forever so its values are not lost on resolve
  temporaryRepository: asClass(MapSettingsRepository, { lifetime: Lifetime.SINGLETON }),
  tokenRepository: asClass(InMemoryTokenRepository),

  // concurrent locking support for SCIM use cases
  entityRepositoryLock: asClass(ReadWriteLock, { lifetime: Lifetime.SINGLETON }),

  // register the use cases as functions
  addAuthProvider: asFunction(AddAuthProvider),
  addGroup: asFunction(AddGroup),
  addUser: asFunction(AddUser),
  assignNameIdentifier: asFunction(AssignNameIdentifier),
  cleanAuthProviders: asFunction(CleanAuthProviders),
  convertFromProviders: asFunction(ConvertFromProviders),
  decodeSamlMessage: asFunction(DecodeSamlMessage),
  deleteAuthProvider: asFunction(DeleteAuthProvider),
  deleteWebToken: asFunction(DeleteWebToken),
  fetchSamlMetadata: asFunction(FetchSamlMetadata),
  findDevelopmentCerts: asFunction(FindDevelopmentCerts),
  findRequest: asFunction(FindRequest),
  findUserProfile: asFunction(FindUserProfile),
  generateFormAction: asFunction(GenerateFormAction),
  generateLoginUrl: asFunction(GenerateLoginUrl),
  generateSamlResponse: asFunction(GenerateSamlResponse),
  getAuthProviders: asFunction(GetAuthProviders),
  getDomainLeader: asFunction(GetDomainLeader),
  getDomainMembers: asFunction(GetDomainMembers),
  getGroup: asFunction(GetGroup),
  getGroups: asFunction(GetGroups),
  getIdPConfiguration: asFunction(GetIdPConfiguration),
  getProvisioningDomains: asFunction(GetProvisioningDomains),
  getProvisioningServers: asFunction(GetProvisioningServers),
  getSamlAuthnContext: asFunction(GetSamlAuthnContext),
  getSamlConfiguration: asFunction(GetSamlConfiguration),
  getSessionSecret: asFunction(GetSessionSecret),
  getUser: asFunction(GetUser),
  getUsers: asFunction(GetUsers),
  groomKeyFile: asFunction(GroomKeyFile),
  hashPassword: asFunction(HashPassword),
  isClientAuthorized: asFunction(IsClientAuthorized),
  isReady: asFunction(IsReady),
  loadAuthorityCerts: asFunction(LoadAuthorityCerts),
  parseSamlRequest: asFunction(ParseSamlRequest),
  patchGroup: asFunction(PatchGroup),
  patchUser: asFunction(PatchUser),
  readConfiguration: asFunction(ReadConfiguration),
  receiveUserProfile: asFunction(ReceiveUserProfile),
  registerWebToken: asFunction(RegisterWebToken),
  removeGroup: asFunction(RemoveGroup),
  removeUser: asFunction(RemoveUser),
  startRequest: asFunction(StartRequest),
  tidyAuthProviders: asFunction(TidyAuthProviders),
  updateGroup: asFunction(UpdateGroup),
  updateUser: asFunction(UpdateUser),
  validateAuthProvider: asFunction(ValidateAuthProvider),
  validateCredentials: asFunction(ValidateCredentials),
  validateSamlRequest: asFunction(ValidateSamlRequest),
  validateSamlResponse: asFunction(ValidateSamlResponse),
  validateSwarmConfig: asFunction(ValidateSwarmConfig),
  validateWebToken: asFunction(ValidateWebToken),
  verifyPassword: asFunction(VerifyPassword),
  verifyWebToken: asFunction(VerifyWebToken),
  writeConfiguration: asFunction(WriteConfiguration),

  // register values that change based on environment (there should be very few
  // and only as they relate to automated testing)
  dotenvFile: asFunction(() => process.env.NODE_ENV === 'automated_tests' ? 'test/test-dot.env' : '.env')
})

export async function registerLateBindings() {
  // Register the appropriate configuration file data source as a class, based
  // on whether a certain file exists or not. The default is the .env file it
  // nothing else.
  if (fs.existsSync('config.toml') && process.env.NODE_ENV !== 'automated_tests') {
    container.register({
      tomlFile: asValue('config.toml'),
      configSource: asClass(TomlSource),
    })
  } else {
    container.register({
      configSource: asClass(DotenvSource),
    })
  }

  const settings = container.resolve('settingsRepository')
  const constructLogger = ConstructLogger({ settingsRepository: settings })
  const logger = await constructLogger()
  let CredentialsRepository
  const p4port = settings.get('P4PORT')
  if (p4port && settings.has('ADMIN_P4_AUTH')) {
    logger.debug('container: using Helix admin authentication')
    CredentialsRepository = HelixCredentialsRepository
  } else {
    logger.debug('container: using envar admin authentication')
    CredentialsRepository = EnvCredentialsRepository
  }
  let AssertionRepository
  let RequestRepository
  let UserRepository
  let KeyValueConnector
  if (settings.has('REDIS_URL') || settings.has('SENTINEL_CONFIG')) {
    logger.debug('container: registering redis-login repositories')
    AssertionRepository = RedisAssertionRepository
    RequestRepository = RedisRequestRepository
    UserRepository = RedisUserRepository
    KeyValueConnector = RedisConnector
  } else {
    logger.debug('container: registering in-memory-login repositories')
    AssertionRepository = InMemoryAssertionRepository
    RequestRepository = InMemoryRequestRepository
    UserRepository = InMemoryUserRepository
    KeyValueConnector = DummyRedisConnector
  }
  let EntityRepository
  const provisioning = settings.get('PROVISIONING')
  if (p4port || provisioning) {
    logger.debug('container: registering p4d-helix repositories')
    EntityRepository = HelixEntityRepository
  } else {
    logger.debug('container: registering in-memory-helix repositories')
    EntityRepository = InMemoryEntityRepository
  }
  const scimLogger = await constructLogger('scim')
  container.register({
    // register the data repositories as classes
    credentialsRepository: asClass(CredentialsRepository),

    // register the data connectors
    redisSentinel: asFunction(RedisSentinel),
    // asFunction (not asClass) so construction can await connector.ready --
    // needed because resolving a Redis Sentinel configuration is inherently
    // asynchronous, unlike constructing the connector itself (HAS-706).
    // Consumers must await container.resolve('redisConnector').
    redisConnector: asFunction(async ({ redisSentinel, settingsRepository, loadAuthorityCerts }) => {
      const connector = new KeyValueConnector({ redisSentinel, settingsRepository, loadAuthorityCerts })
      if (connector.ready) {
        await connector.ready
      }
      return connector
    }, { lifetime: Lifetime.SINGLETON }),

    // register the data repositories as classes
    entityRepository: asClass(EntityRepository),
    assertionRepository: asClass(AssertionRepository),
    requestRepository: asClass(RequestRepository),
    userRepository: asClass(UserRepository),

    // register singletons as values
    logger: asValue(logger),
    scimLogger: asValue(scimLogger),
  })
}
await registerLateBindings()

export default container
