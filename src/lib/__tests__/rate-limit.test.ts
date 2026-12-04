// Run with: npm test (ts-node + Node's built-in test runner).

import assert from 'node:assert/strict'
import test from 'node:test'
import { createRateLimiter } from '../rate-limit'
import { PUBLIC_AI_CALLS_PER_HOUR, REGISTRATIONS_PER_DAY } from '../public-limits'

const HOUR = 60 * 60 * 1000

test('check(): 20 public AI calls per hour per IP, the 21st is refused', () => {
  const rl = createRateLimiter(PUBLIC_AI_CALLS_PER_HOUR, HOUR)
  for (let i = 0; i < 20; i++) assert.equal(rl.check('1.2.3.4', i), false, `call ${i + 1}`)
  assert.equal(rl.check('1.2.3.4', 20), true)
  assert.equal(rl.check('5.6.7.8', 20), false, 'other IPs are unaffected')
  assert.equal(rl.check('1.2.3.4', HOUR + 1), false, 'allowed again once the window slides')
})

test('isLimited() peeks without recording', () => {
  const rl = createRateLimiter(2, HOUR)
  for (let i = 0; i < 10; i++) assert.equal(rl.isLimited('ip', i), false)
  rl.record('ip', 1)
  rl.record('ip', 2)
  assert.equal(rl.isLimited('ip', 3), true)
})

test('registrations: only recorded successes count toward the daily limit', () => {
  const DAY = 24 * HOUR
  const rl = createRateLimiter(REGISTRATIONS_PER_DAY, DAY)
  // Many failed attempts (never recorded) do not lock the IP out.
  for (let i = 0; i < 50; i++) assert.equal(rl.isLimited('ip', i), false)
  for (let i = 0; i < 5; i++) rl.record('ip', 100 + i)
  assert.equal(rl.isLimited('ip', 200), true, '6th registration of the day refused')
  assert.equal(rl.isLimited('ip', 100 + DAY + 10), false, 'next day allowed again')
})
