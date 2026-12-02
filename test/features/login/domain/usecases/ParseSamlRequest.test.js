//
// Copyright 2026 Perforce Software
//
import { AssertionError } from 'node:assert'
import * as zlib from 'node:zlib'
import { assert } from 'chai'
import { describe, it } from 'mocha'
import samlp from 'samlp'
import DecodeSamlMessage from 'helix-auth-svc/lib/features/login/domain/usecases/DecodeSamlMessage.js'
import ParseSamlRequest from 'helix-auth-svc/lib/features/login/domain/usecases/ParseSamlRequest.js'

const deflated = (xml) => zlib.deflateRawSync(Buffer.from(xml)).toString('base64')

// An AuthnRequest of the kind a service provider such as Swarm sends to the
// 1-step /saml/login route.
const authnRequest = (attributes = '', inner = '') => [
  '<samlp:AuthnRequest xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol"',
  ' xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion"',
  ' ID="_8f3a2c" Version="2.0" IssueInstant="2026-12-01T00:00:00Z"',
  ' Destination="https://has.example.com/saml/login"',
  ' AssertionConsumerServiceURL="https://swarm.example.com/api/v10/session"',
  attributes, '>',
  '<saml:Issuer>urn:swarm-example:sp</saml:Issuer>',
  inner,
  '</samlp:AuthnRequest>'
].join('')

const samlpParse = (samlRequest) => new Promise((resolve, reject) => {
  samlp.parseRequest({ query: { SAMLRequest: samlRequest } }, (err, data) => {
    err ? reject(err) : resolve(data)
  })
})

describe('ParseSamlRequest use case', function () {
  const usecase = ParseSamlRequest({ decodeSamlMessage: DecodeSamlMessage() })

  it('should raise an error for invalid input', function () {
    assert.throws(() => ParseSamlRequest({ decodeSamlMessage: null }), AssertionError)
  })

  it('should return the request properties', function () {
    const inner = [
      '<samlp:RequestedAuthnContext Comparison="exact">',
      '<saml:AuthnContextClassRef>urn:oasis:names:tc:SAML:2.0:ac:classes:Password</saml:AuthnContextClassRef>',
      '</samlp:RequestedAuthnContext>'
    ].join('')
    const data = usecase(deflated(authnRequest(' ForceAuthn="true"', inner)))
    assert.deepEqual(data, {
      issuer: 'urn:swarm-example:sp',
      assertionConsumerServiceURL: 'https://swarm.example.com/api/v10/session',
      destination: 'https://has.example.com/saml/login',
      forceAuthn: 'true',
      id: '_8f3a2c',
      requestedAuthnContext: {
        authnContextClassRef: 'urn:oasis:names:tc:SAML:2.0:ac:classes:Password'
      }
    })
  })

  it('should return the same properties as samlp.parseRequest() did', async function () {
    const inner = [
      '<samlp:RequestedAuthnContext Comparison="exact">',
      '<saml:AuthnContextClassRef>urn:oasis:names:tc:SAML:2.0:ac:classes:Password</saml:AuthnContextClassRef>',
      '</samlp:RequestedAuthnContext>'
    ].join('')
    for (const xml of [authnRequest(), authnRequest(' ForceAuthn="true"', inner)]) {
      const encoded = deflated(xml)
      const expected = await samlpParse(encoded)
      // samlp also reports the subject, which the route does not use
      delete expected.subject
      assert.deepEqual(usecase(encoded), expected)
    }
  })

  it('should ignore an ambiguous authentication context', function () {
    const inner = [
      '<samlp:RequestedAuthnContext>',
      '<saml:AuthnContextClassRef>urn:a</saml:AuthnContextClassRef>',
      '<saml:AuthnContextClassRef>urn:b</saml:AuthnContextClassRef>',
      '</samlp:RequestedAuthnContext>'
    ].join('')
    const data = usecase(deflated(authnRequest('', inner)))
    assert.notProperty(data, 'requestedAuthnContext')
  })

  it('should reject a message that is not an AuthnRequest', function () {
    const xml = '<samlp:LogoutRequest xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol" ID="_a"/>'
    assert.throws(() => usecase(deflated(xml)), /not an AuthnRequest/)
  })

  it('should reject an AuthnRequest without an ID', function () {
    const xml = '<samlp:AuthnRequest xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol"/>'
    assert.throws(() => usecase(deflated(xml)), /no ID/)
  })

  it('should reject a missing request', function () {
    assert.throws(() => usecase(undefined), /missing/)
  })
})
