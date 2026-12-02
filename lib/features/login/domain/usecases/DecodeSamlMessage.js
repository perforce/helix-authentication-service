//
// Copyright 2026 Perforce Software
//
import * as zlib from 'node:zlib'
import { DOMParser } from '@xmldom/xmldom'
import {
  SAML_MESSAGE_MAX_ENCODED_LENGTH,
  SAML_MESSAGE_MAX_XML_BYTES
} from 'helix-auth-svc/lib/constants.js'

// Longest part of a parser error message to include in our own error, since
// the parser may quote the offending input, which comes from the client.
const MAX_REASON_LENGTH = 120

/**
 * Decode a SAML protocol message (SAMLRequest or SAMLResponse) received from a
 * client into an XML document. The message is base64, and deflated when it
 * arrives by the HTTP-Redirect binding.
 *
 * Unauthenticated clients can send these messages, so oversized or malformed
 * input is refused quickly and without logging: the size is checked before and
 * after inflating, and the parser stops at the first error rather than
 * reporting one error per character to the console (HAS-749).
 *
 * @return {Function} decodeSamlMessage(encoded) returning the parsed Document.
 * @throws {Error} if the message is missing, too large, or not well-formed XML.
 */
export default () => {
  return (encoded) => {
    if (encoded === undefined || encoded === null || encoded === '') {
      throw new Error('SAML message is missing')
    }
    if (typeof encoded !== 'string') {
      throw new Error('SAML message must be a single value')
    }
    if (encoded.length > SAML_MESSAGE_MAX_ENCODED_LENGTH) {
      throw new Error('SAML message is too large')
    }
    const xml = decodeToXml(Buffer.from(encoded, 'base64'))
    return parseStrictly(xml)
  }
}

function decodeToXml(input) {
  if (input[0] === 0x3c) {
    // starts with '<', so the content is only base64-encoded, not deflated
    if (input.length > SAML_MESSAGE_MAX_XML_BYTES) {
      throw new Error('SAML message is too large')
    }
    return input.toString('utf-8')
  }
  try {
    return zlib.inflateRawSync(input, { maxOutputLength: SAML_MESSAGE_MAX_XML_BYTES }).toString('utf-8')
  } catch (err) {
    if (err.code === 'ERR_BUFFER_TOO_LARGE') {
      throw new Error('SAML message is too large', { cause: err })
    }
    throw new Error('SAML message could not be decoded', { cause: err })
  }
}

function parseStrictly(xml) {
  const fail = (message) => {
    throw new Error(String(message))
  }
  let doc
  try {
    doc = new DOMParser({
      errorHandler: { warning: () => {}, error: fail, fatalError: fail }
    }).parseFromString(xml, 'text/xml')
  } catch (err) {
    const reason = String(err.message).slice(0, MAX_REASON_LENGTH)
    throw new Error(`SAML message is not well-formed XML: ${reason}`, { cause: err })
  }
  if (!doc || !doc.documentElement) {
    throw new Error('SAML message is not well-formed XML')
  }
  // SAML messages never carry a document type declaration (DTD)
  for (let node = doc.firstChild; node; node = node.nextSibling) {
    if (node.nodeType === node.DOCUMENT_TYPE_NODE) {
      throw new Error('SAML message must not contain a DOCTYPE')
    }
  }
  return doc
}
