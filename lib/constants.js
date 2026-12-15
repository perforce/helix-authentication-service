//
// Copyright 2023 Perforce Software
//

// Mapping of settings whose names changed (old to new).
export const renamedSettings = {
  'SAML_SP_ISSUER': 'SAML_SP_ENTITY_ID',
  'SAML_IDP_ISSUER': 'SAML_IDP_ENTITY_ID',
  'SP_CERT_FILE': 'CERT_FILE',
  'SP_KEY_FILE': 'KEY_FILE',
}

// Settings that name a file whose contents are read into a twin setting, for
// configuration files that do not embed the value directly (e.g. .env), and for
// the same settings given in the process environment (HAS-758). Keyed by the
// file setting, valued by the setting that receives the contents.
//
// Other file-based settings may be public/private key pairs, binary files, or
// the value is a file glob and not a filename. As such, these are ignored.
export const fileSettingsRead = {
  'AUTH_PROVIDERS_FILE': 'AUTH_PROVIDERS',
  'IDP_CONFIG_FILE': 'IDP_CONFIG',
  'SAML_IDP_METADATA_FILE': 'SAML_IDP_METADATA',
  'SENTINEL_CONFIG_FILE': 'SENTINEL_CONFIG',
}

// Mapping of OIDC settings from environment variable names to provider properties.
export const oidcNameMapping = {
  'OIDC_CLIENT_ID': 'clientId',
  'OIDC_CLIENT_CERT': 'clientCert',
  'OIDC_CLIENT_CERT_FILE': 'clientCertFile',
  'OIDC_CLIENT_KEY': 'clientKey',
  'OIDC_CLIENT_KEY_FILE': 'clientKeyFile',
  'OIDC_CLIENT_SECRET': 'clientSecret',
  'OIDC_CLIENT_SECRET_FILE': 'clientSecretFile',
  'OIDC_CODE_CHALLENGE_METHOD': 'codeChallenge',
  'OIDC_INFO_LABEL': 'label',
  'OIDC_ISSUER_URI': 'issuerUri',
  'OIDC_MAX_AGE': 'maxAge',
  'OIDC_SELECT_ACCOUNT': 'selectAccount',
  'OIDC_TOKEN_SIGNING_ALGO': 'signingAlgo'
}

// Mapping of SAML settings from environment variable names to provider properties.
export const samlNameMapping = {
  'IDP_CERT': 'idpCert',
  'IDP_CERT_FILE': 'idpCertFile',
  'SAML_AUTHN_CONTEXT': 'authnContext',
  'SAML_DISABLE_CONTEXT': 'disableContext',
  'SAML_FORCE_AUTHN': 'forceAuthn',
  'SAML_IDP_ENTITY_ID': 'idpEntityId',
  'SAML_IDP_METADATA': 'metadata',
  'SAML_IDP_METADATA_FILE': 'metadataFile',
  'SAML_IDP_METADATA_URL': 'metadataUrl',
  'SAML_IDP_SLO_URL': 'logoutUrl',
  'SAML_IDP_SSO_URL': 'signonUrl',
  'SAML_INFO_LABEL': 'label',
  'SAML_NAMEID_FORMAT': 'nameIdFormat',
  'SAML_SP_AUDIENCE': 'audience',
  'SAML_SP_ENTITY_ID': 'spEntityId',
  'SAML_WANT_ASSERTION_SIGNED': 'wantAssertionSigned',
  'SAML_WANT_RESPONSE_SIGNED': 'wantResponseSigned',
  'SP_KEY_ALGO': 'keyAlgorithm'
}

// List of settings that are neither shared nor received via the REST API.
export const blockedSettings = [
  'ADMIN_ENABLED',
  'ADMIN_P4_AUTH',
  'ADMIN_PASSWD_FILE',
  'ADMIN_USERNAME',
  'BEARER_TOKEN',
  'BEARER_TOKEN_FILE',
  'KEY_FILE',
  'OAUTH_SIGNING_KEY_FILE',
  'PFX_FILE',
  'REDIS_KEY_FILE',
  'SESSION_SECRET',
  'SESSION_SECRET_FILE',
  'SP_KEY_FILE',
]

// The well-known placeholder value historically shipped in defaults.env,
// example.env, and example.toml for secrets such as BEARER_TOKEN. Code that
// reads a configured secret should treat this value the same as unset,
// since it is public and must never be trusted as a real credential.
export const DEFAULT_SECRET = 'keyboard cat'

// Largest SAML message (a SAMLRequest or SAMLResponse received from a client)
// that the service will decode, measured as XML after base64 decoding and, for
// the redirect binding, inflating. Real AuthnRequests and logout messages are a
// few kilobytes; without a limit, a deflated request of about 13 KB inflates to
// 10 MB of XML and ties up the service for a long time (HAS-749).
export const SAML_MESSAGE_MAX_XML_BYTES = 64 * 1024

// Largest encoded (base64) SAML message accepted, which is the base64 length of
// SAML_MESSAGE_MAX_XML_BYTES, so that a message is refused before it is decoded.
export const SAML_MESSAGE_MAX_ENCODED_LENGTH = 4 * Math.ceil(SAML_MESSAGE_MAX_XML_BYTES / 3)

// SHA-256 hashes of the public keys (DER-encoded SubjectPublicKeyInfo) of the
// sample development key pairs in certs/. Their private keys ship with the
// product, so anything signed with or trusted through one of them can be
// forged by anyone (HAS-750, HAS-754). Matching on the public key rather than
// the certificate also catches a certificate reissued on the same key.
export const SAMPLE_PUBLIC_KEY_HASHES = [
  // certs/ca.crt and ca.key (the fake certificate authority)
  'f45817664ccbebe4ffef67815e9a8290a05c512225dea990a72f02bd56ef1252',
  // certs/server.crt, server.key, server-rsa.key, encrypted.key, server.p12
  'b72ffa3905d319e7230d856eb2d5bca8ce88d00d86fa3d11b23291021b14f1a5',
  // certs/cluster.crt and cluster.key
  'ca3a74786e64b8cf123ee6fdad62f6deea5f115bb3c41f3e89f284c36bdf5b13'
]
