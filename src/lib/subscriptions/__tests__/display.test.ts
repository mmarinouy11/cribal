// Run with: npm test (ts-node + Node's built-in test runner).

import assert from 'node:assert/strict'
import test from 'node:test'
import { daysLeftLabel, formatTrialDate, pickerDateLabel, subscriptionBanner } from '../display'
import { toActionFailure } from '../../authz/action-result'
import { ReadOnlyError } from '../../authz/errors'

const DAY = 24 * 60 * 60 * 1000
const NOW = new Date('2026-12-04T13:00:00Z')
const at = (days: number) => new Date(new Date('2026-12-04T15:00:00Z').getTime() + days * DAY)

test('banner from 7 days before the trial end, with days left', () => {
  assert.equal(subscriptionBanner({ status: 'TRIALING', trialEndsAt: at(8), courtesy: false }, NOW), null)
  assert.deepEqual(subscriptionBanner({ status: 'TRIALING', trialEndsAt: at(7), courtesy: false }, NOW), {
    kind: 'ending',
    message: 'Te quedan 7 días de prueba',
  })
  assert.equal(subscriptionBanner({ status: 'TRIALING', trialEndsAt: at(1), courtesy: false }, NOW)?.message, 'Te queda 1 día de prueba')
  assert.equal(subscriptionBanner({ status: 'TRIALING', trialEndsAt: at(0), courtesy: false }, NOW)?.message, 'Hoy termina tu prueba')
  assert.equal(
    subscriptionBanner({ status: 'TRIALING', trialEndsAt: at(3), courtesy: true }, NOW)?.message,
    'Te quedan 3 días de tu período de cortesía'
  )
})

test('banner when read-only; none for an active plan', () => {
  assert.deepEqual(subscriptionBanner({ status: 'EXPIRED', trialEndsAt: at(-1), courtesy: false }, NOW), {
    kind: 'expired',
    message: 'Tu prueba terminó. Activá tu plan para seguir recibiendo oportunidades.',
  })
  assert.equal(subscriptionBanner({ status: 'TRIALING', trialEndsAt: at(-1), courtesy: true }, NOW)?.kind, 'expired')
  assert.equal(subscriptionBanner({ status: 'ACTIVE', trialEndsAt: null, courtesy: false }, NOW), null)
})

test('read-only writes map to READ_ONLY with the activation message', () => {
  assert.deepEqual(toActionFailure(new ReadOnlyError()), {
    ok: false,
    code: 'READ_ONLY',
    message: 'Tu prueba terminó. Activá tu plan para seguir.',
  })
})

test('trial date and days left labels (Montevideo)', () => {
  assert.equal(formatTrialDate(new Date('2027-03-04T15:00:00Z')), '4 de marzo de 2027')
  assert.equal(daysLeftLabel(at(12), NOW), 'quedan 12 días')
  assert.equal(daysLeftLabel(at(-1), NOW), 'terminó')
})

test('picker dates read in Spanish order', () => {
  assert.equal(pickerDateLabel('2026-12-04'), '04/12/2026')
  assert.equal(pickerDateLabel(''), '')
})
