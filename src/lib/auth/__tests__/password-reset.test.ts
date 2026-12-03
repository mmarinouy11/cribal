// Run with: npm test (ts-node + Node's built-in test runner).

import assert from 'node:assert/strict'
import test from 'node:test'
import {
  GENERIC_RESET_MESSAGE,
  generateResetToken,
  hashResetToken,
  isResetTokenUsable,
  resetTokenExpiry,
} from '../password-reset-token'
import {
  performPasswordReset,
  performPasswordResetRequest,
  type RequestResetDeps,
  type StoredResetToken,
} from '../password-reset-core'
import { createRateLimiter } from '../../rate-limit'

const now = new Date('2026-12-03T12:00:00Z')

// --- Token helpers ----------------------------------------------------------

test('isResetTokenUsable: valid, expired, used and missing', () => {
  const future = new Date(now.getTime() + 60_000)
  const past = new Date(now.getTime() - 60_000)
  assert.equal(isResetTokenUsable({ expiresAt: future, usedAt: null }, now), true)
  assert.equal(isResetTokenUsable({ expiresAt: past, usedAt: null }, now), false, 'expired')
  assert.equal(isResetTokenUsable({ expiresAt: future, usedAt: now }, now), false, 'already used')
  assert.equal(isResetTokenUsable(null, now), false)
})

test('hashResetToken is deterministic and never equals the raw token', () => {
  const { raw, hash } = generateResetToken()
  assert.equal(hash, hashResetToken(raw))
  assert.notEqual(hash, raw) // only the hash is stored, never the raw value
})

test('generateResetToken yields a fresh token each time', () => {
  assert.notEqual(generateResetToken().raw, generateResetToken().raw)
})

test('resetTokenExpiry is one hour after creation', () => {
  assert.equal(resetTokenExpiry(now).getTime(), now.getTime() + 60 * 60 * 1000)
})

// --- Rate limiter -----------------------------------------------------------

test('rate limiter blocks after max within the window, per key, and resets', () => {
  const rl = createRateLimiter(2, 1000)
  assert.equal(rl.check('a', 0), false)
  assert.equal(rl.check('a', 1), false)
  assert.equal(rl.check('a', 2), true, 'third hit is limited')
  assert.equal(rl.check('b', 2), false, 'a different key is independent')
  assert.equal(rl.check('a', 2000), false, 'window slid, allowed again')
})

// --- Request flow: no user enumeration --------------------------------------

function requestDeps(overrides: Partial<RequestResetDeps> = {}): {
  deps: RequestResetDeps
  calls: { findUser: number; store: number; send: number; invalidate: number }
} {
  const calls = { findUser: 0, store: 0, send: 0, invalidate: 0 }
  const deps: RequestResetDeps = {
    isIpLimited: () => false,
    isEmailLimited: () => false,
    findUserByEmail: async (email) => {
      calls.findUser++
      return email === 'known@cribal.uy' ? { id: 'u1', email, name: 'Ana' } : null
    },
    invalidateUserTokens: async () => {
      calls.invalidate++
    },
    storeToken: async () => {
      calls.store++
    },
    sendLink: async () => {
      calls.send++
    },
    now: () => now,
    ...overrides,
  }
  return { deps, calls }
}

test('request returns the same generic message for known and unknown emails', async () => {
  const known = requestDeps()
  const unknown = requestDeps()

  const a = await performPasswordResetRequest('known@cribal.uy', known.deps)
  const b = await performPasswordResetRequest('nobody@cribal.uy', unknown.deps)

  assert.equal(a.message, GENERIC_RESET_MESSAGE)
  assert.equal(b.message, GENERIC_RESET_MESSAGE)
  assert.equal(a.message, b.message) // indistinguishable → no enumeration
  assert.equal(a.ok, true)
  assert.equal(b.ok, true)

  // Known email issues a token + email; unknown one does nothing.
  assert.equal(known.calls.store, 1)
  assert.equal(known.calls.send, 1)
  assert.equal(unknown.calls.store, 0)
  assert.equal(unknown.calls.send, 0)
})

test('request normalizes the email before lookup', async () => {
  let seen = ''
  const { deps } = requestDeps({
    findUserByEmail: async (email) => {
      seen = email
      return null
    },
  })
  await performPasswordResetRequest('  Known@Cribal.UY  ', deps)
  assert.equal(seen, 'known@cribal.uy')
})

test('rate-limited request stays generic and never hits the database', async () => {
  const { deps, calls } = requestDeps({ isIpLimited: () => true })
  const result = await performPasswordResetRequest('known@cribal.uy', deps)
  assert.equal(result.message, GENERIC_RESET_MESSAGE)
  assert.equal(calls.findUser, 0)
})

// --- Reset flow: single use + expiry ----------------------------------------

function resetDeps(token: StoredResetToken | null, consumeWins = true) {
  const calls = { setPassword: 0, consume: 0 }
  const deps = {
    findTokenByHash: async () => token,
    consumeToken: async () => {
      calls.consume++
      return consumeWins
    },
    setPassword: async () => {
      calls.setPassword++
    },
    now: () => now,
  }
  return { deps, calls }
}

const usableToken: StoredResetToken = {
  id: 't1',
  userId: 'u1',
  expiresAt: new Date(now.getTime() + 60_000),
  usedAt: null,
}

test('reset rejects a password shorter than the minimum', async () => {
  const { deps, calls } = resetDeps(usableToken)
  const result = await performPasswordReset('hash', 'short', deps)
  assert.equal(result.ok, false)
  assert.ok(result.error?.includes('al menos'))
  assert.equal(calls.setPassword, 0)
})

test('reset rejects a missing, expired or already-used token', async () => {
  const strong = 'nuevaClave123'

  const missing = resetDeps(null)
  assert.equal((await performPasswordReset('hash', strong, missing.deps)).ok, false)
  assert.equal(missing.calls.setPassword, 0)

  const expired = resetDeps({ ...usableToken, expiresAt: new Date(now.getTime() - 1) })
  assert.equal((await performPasswordReset('hash', strong, expired.deps)).ok, false)

  const used = resetDeps({ ...usableToken, usedAt: now })
  assert.equal((await performPasswordReset('hash', strong, used.deps)).ok, false)
  assert.equal(used.calls.consume, 0, 'a used token is rejected before consuming')
})

test('reset succeeds once and sets the password', async () => {
  const { deps, calls } = resetDeps(usableToken)
  const result = await performPasswordReset('hash', 'nuevaClave123', deps)
  assert.equal(result.ok, true)
  assert.equal(calls.setPassword, 1)
})

test('reset is single-use: a lost consume race does not set the password', async () => {
  // Token looked usable but another concurrent submit consumed it first.
  const { deps, calls } = resetDeps(usableToken, false)
  const result = await performPasswordReset('hash', 'nuevaClave123', deps)
  assert.equal(result.ok, false)
  assert.equal(calls.setPassword, 0)
})
