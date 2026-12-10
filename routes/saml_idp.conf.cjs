//
// Authentication service SAML IdP configuration file.
//
// For information regarding the configuration of P4AS for use with Swarm, see
// https://www.perforce.com/manuals/helix-auth-svc/Content/HAS/example-swarm-config.html
//

//
// Define the configuration of the SAML identity provider implementation
// in this authentication service. That is, how this service will act as
// an identity provider to SAML clients, in particular Perforce Swarm.
//
// No service providers are configured by default, and the service does not act
// as an identity provider until at least one is added below; until then the
// IdP routes (/saml/validate, /saml/login, and /saml/idp/metadata) respond with
// 404 Not Found (HAS-754). When adding a service provider, also set
// SAML_CERT_FILE and SAML_KEY_FILE to a certificate and key of your own, as the
// service refuses to act as an identity provider with the sample certificates.
//
module.exports = {
  //
  // The top-level property names are the SP entity identifiers, and the value
  // defines one or more properties associated with that service provider.
  //
  // The acsUrl property defines the corresponding assertion consumer service
  // (ACS) URL for the SP. For example:
  //
  // 'urn:swarm-example:sp': {
  //   acsUrl: 'https://swarm.example.com/api/v10/session'
  // },
  //
  // The top-level property name can contain wildcards (* and ?), in which case
  // the minimatch library will be used to match against the audience provided
  // by the service provider. c.f. https://github.com/isaacs/minimatch
  //
  // 'urn:swarm-201?.*:sp': {
  //   acsUrl: 'https://swarm.example.com/login'
  // },
  //
  // Support for Swarm installations configured to connect with multiple Helix
  // Core Server instances is shown below, in the form of two settings named
  // `acsUrls` and `acsUrlRe`, which take the place of `acsUrl`.
  //
  // 'urn:swarm-group:sp': {
  //   acsUrls: [
  //     'http://swarm.example.com/chicago/api/v10/session',
  //     'http://swarm.example.com/tokyo/api/v10/session',
  //   ]
  // },
  // 'urn:swarm-cluster:sp': {
  //   acsUrlRe: 'https://swarm\\.example\\.com/[^/]+/api/v10/session'
  // },
  //
  // The acsUrlRe regular expression must match the entire URL, as if it
  // began with ^ and ended with $.
  //
  // The format for the acsUrlRe regular expression is documented here:
  // https://developer.mozilla.org/en-US/docs/Web/JavaScript/Guide/Regular_Expressions
  //
}
