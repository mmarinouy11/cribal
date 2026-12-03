// Run with: npm test (ts-node + Node's built-in test runner).

import assert from 'node:assert/strict'
import test from 'node:test'

process.env.NEXTAUTH_SECRET = 'test-unsubscribe-secret-aaaaaaaaaaaaaaaa'
process.env.NEXT_PUBLIC_SITE_URL = 'https://cribal.uy'

import {
  signUnsubscribeToken,
  verifyUnsubscribeToken,
  unsubscribeUrl,
  unsubscribeHeaders,
  removeEmailFromList,
  type UnsubscribeTarget,
} from '../unsubscribe'

const newsletter: UnsubscribeTarget = { t: 'newsletter', email: 'ana@example.com' }
const digest: UnsubscribeTarget = {
  t: 'digest',
  companyId: 'company-123',
  email: 'ana@example.com',
}

test('a signed token round-trips back to its target', () => {
  assert.deepEqual(verifyUnsubscribeToken(signUnsubscribeToken(newsletter)), newsletter)
  assert.deepEqual(verifyUnsubscribeToken(signUnsubscribeToken(digest)), digest)
})

test('a tampered payload fails verification', () => {
  const token = signUnsubscribeToken(newsletter)
  const [, sig] = token.split('.')
  // Re-encode a different email but keep the original signature.
  const forgedPayload = Buffer.from(
    JSON.stringify({ t: 'newsletter', email: 'evil@example.com' }),
    'utf8'
  ).toString('base64url')
  assert.equal(verifyUnsubscribeToken(`${forgedPayload}.${sig}`), null)
})

test('a tampered signature fails verification', () => {
  const token = signUnsubscribeToken(newsletter)
  const [payload] = token.split('.')
  assert.equal(verifyUnsubscribeToken(`${payload}.not-the-right-signature`), null)
})

test('a token signed with another secret fails verification', () => {
  const token = signUnsubscribeToken(newsletter)
  process.env.NEXTAUTH_SECRET = 'a-completely-different-secret-bbbbbbbbbb'
  assert.equal(verifyUnsubscribeToken(token), null)
  process.env.NEXTAUTH_SECRET = 'test-unsubscribe-secret-aaaaaaaaaaaaaaaa'
})

test('garbage and empty tokens return null, never throw', () => {
  assert.equal(verifyUnsubscribeToken(''), null)
  assert.equal(verifyUnsubscribeToken('nodot'), null)
  assert.equal(verifyUnsubscribeToken('...'), null)
  assert.equal(verifyUnsubscribeToken('%%%.%%%'), null)
})

test('unsubscribe URL points at /baja on the site with a token', () => {
  const url = unsubscribeUrl(newsletter)
  assert.ok(url.startsWith('https://cribal.uy/baja?token='))
  const token = decodeURIComponent(url.split('token=')[1])
  assert.deepEqual(verifyUnsubscribeToken(token), newsletter)
})

test('one-click headers carry the https URL and One-Click post', () => {
  const headers = unsubscribeHeaders(digest)
  assert.ok(headers['List-Unsubscribe'].includes('https://cribal.uy/baja?token='))
  assert.equal(headers['List-Unsubscribe-Post'], 'List-Unsubscribe=One-Click')
})

test('a digest token round-trips with both companyId and recipient email', () => {
  const back = verifyUnsubscribeToken(signUnsubscribeToken(digest))
  assert.deepEqual(back, digest)
})

test('a digest payload without the email fails the shape check', () => {
  // A digest token must carry companyId AND email; a payload missing email is
  // rejected regardless of signature (the signature is wrong here too).
  const payloadLess = Buffer.from(JSON.stringify({ t: 'digest', companyId: 'c1' }), 'utf8').toString(
    'base64url'
  )
  assert.equal(verifyUnsubscribeToken(`${payloadLess}.whatever`), null)
})

test('removeEmailFromList removes only the target address and is idempotent', () => {
  const list = ['ana@example.com', 'ceo@example.com', 'ops@example.com']
  const after = removeEmailFromList(list, 'ana@example.com')
  assert.deepEqual(after, ['ceo@example.com', 'ops@example.com'])
  // Idempotent: removing an address already gone leaves the list unchanged.
  assert.deepEqual(removeEmailFromList(after, 'ana@example.com'), after)
  // Case-insensitive match.
  assert.deepEqual(removeEmailFromList(list, 'ANA@Example.com'), [
    'ceo@example.com',
    'ops@example.com',
  ])
  // Unknown address: no change.
  assert.deepEqual(removeEmailFromList(list, 'nobody@example.com'), list)
})
