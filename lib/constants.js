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

// SHA-256 fingerprints of the sample development certificates in certs/
// (server.crt and cluster.crt, both signed by the fake CA in certs/ca.crt).
// Their private keys ship with the product, so a service still using one of
// them as its own certificate can be impersonated by anyone (HAS-750).
export const DEVELOPMENT_CERT_FINGERPRINTS = [
  '4E:0C:DC:2C:22:37:18:8D:55:ED:B9:9E:09:DC:A3:87:63:68:0C:BD:4E:E4:6C:E5:AE:34:A0:93:2C:C6:DE:1C',
  'C7:9D:17:5B:6B:C5:E2:6D:3C:CF:F3:F5:FC:39:21:2B:6C:CB:07:30:4F:1A:94:BC:CF:84:C5:E0:34:C4:6F:A6'
]
