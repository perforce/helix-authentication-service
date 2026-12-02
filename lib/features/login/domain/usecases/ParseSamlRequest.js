//
// Copyright 2026 Perforce Software
//
import * as assert from 'node:assert'

const PROTOCOL_NS = 'urn:oasis:names:tc:SAML:2.0:protocol'
const ASSERTION_NS = 'urn:oasis:names:tc:SAML:2.0:assertion'

/**
 * Parse a SAML AuthnRequest sent to the service acting as an identity provider
 * (the 1-step /saml/login route), returning the same properties that
 * samlp.parseRequest() did. Unlike samlp, the message is size limited and
 * parsed strictly, since any client can send one (HAS-749).
 *
 * @return {Function} parseSamlRequest(samlRequest) returning an object with
 *         id, issuer, destination, assertionConsumerServiceURL, forceAuthn,
 *         and requestedAuthnContext, where present in the request.
 * @throws {Error} if the request is missing, too large, malformed, or is not
 *         an AuthnRequest.
 */
export default ({ decodeSamlMessage }) => {
  assert.ok(decodeSamlMessage, 'decodeSamlMessage must be defined')
  return (samlRequest) => {
    const doc = decodeSamlMessage(samlRequest)
    const root = doc.documentElement
    if (root.localName !== 'AuthnRequest' || root.namespaceURI !== PROTOCOL_NS) {
      throw new Error('SAML message is not an AuthnRequest')
    }
    const data = {}
    const issuer = doc.getElementsByTagNameNS(ASSERTION_NS, 'Issuer')
    if (issuer.length > 0 && issuer[0].textContent) {
      data.issuer = issuer[0].textContent
    }
    const attributes = {
      assertionConsumerServiceURL: 'AssertionConsumerServiceURL',
      destination: 'Destination',
      forceAuthn: 'ForceAuthn',
      id: 'ID'
    }
    for (const [property, attribute] of Object.entries(attributes)) {
      const value = root.getAttribute(attribute)
      if (value) {
        data[property] = value
      }
    }
    if (!data.id) {
      // required by the SAML specification, and used to track the request
      throw new Error('SAML AuthnRequest has no ID')
    }
    // as with samlp, only an unambiguous (single) class reference is used
    const classRefs = doc.getElementsByTagNameNS('*', 'AuthnContextClassRef')
    if (classRefs.length === 1) {
      data.requestedAuthnContext = { authnContextClassRef: classRefs[0].textContent }
    }
    return data
  }
}
