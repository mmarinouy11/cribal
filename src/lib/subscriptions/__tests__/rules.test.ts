// Run with: npm test (ts-node + Node's built-in test runner).

import assert from 'node:assert/strict'
import test from 'node:test'
import {
  dueReminder,
  expiryPatch,
  getAccessLevel,
  initialSubscription,
  isTrialDue,
  reminderSentPatch,
  shouldAutoExtend,
  standardTrialEnd,
  trialDaysLeft,
  trialEndPatch,
  upgradePatch,
  type SubscriptionFacts,
} from '../rules'

const DAY = 24 * 60 * 60 * 1000
// 2026-12-04 10:00 Montevideo (13:00 UTC).
const NOW = new Date('2026-12-04T13:00:00Z')

function sub(over: Partial<SubscriptionFacts> = {}): SubscriptionFacts {
  return {
    plan: 'EMPRESA',
    status: 'TRIALING',
    trialEndsAt: new Date(NOW.getTime() + 10 * DAY),
    trialExtendedAt: null,
    activatedAt: null,
    courtesy: false,
    reminder7SentAt: null,
    reminder3SentAt: null,
    reminder1SentAt: null,
    expiredNoticeSentAt: null,
    ...over,
  }
}

test('access: TRIALING in the future or ACTIVE → full; otherwise read-only', () => {
  assert.equal(getAccessLevel(sub(), NOW), 'FULL')
  assert.equal(getAccessLevel(sub({ status: 'ACTIVE', trialEndsAt: null }), NOW), 'FULL')
  assert.equal(getAccessLevel(sub({ trialEndsAt: new Date(NOW.getTime() - 1) }), NOW), 'READ_ONLY')
  assert.equal(getAccessLevel(sub({ trialEndsAt: NOW }), NOW), 'READ_ONLY')
  assert.equal(getAccessLevel(sub({ status: 'EXPIRED' }), NOW), 'READ_ONLY')
  assert.equal(getAccessLevel(sub({ status: 'CANCELED' }), NOW), 'READ_ONLY')
  assert.equal(getAccessLevel(null, NOW), 'FULL')
})

test('days left are Montevideo calendar days', () => {
  // Ends 2026-12-05 02:00 UTC = 2026-12-04 23:00 Montevideo → same day.
  assert.equal(trialDaysLeft(new Date('2026-12-05T02:00:00Z'), NOW), 0)
  // Ends 2026-12-05 04:00 UTC = 2026-12-05 01:00 Montevideo → tomorrow.
  assert.equal(trialDaysLeft(new Date('2026-12-05T04:00:00Z'), NOW), 1)
  assert.equal(trialDaysLeft(new Date('2026-12-11T15:00:00Z'), NOW), 7)
  assert.equal(trialDaysLeft(null, NOW), null)
})

test('registration trial: EMPRESA 14 days, SOCIO 30 days', () => {
  assert.deepEqual(initialSubscription('EMPRESA', NOW), {
    plan: 'EMPRESA',
    status: 'TRIALING',
    trialEndsAt: new Date(NOW.getTime() + 14 * DAY),
  })
  assert.equal(initialSubscription('SOCIO', NOW).trialEndsAt.getTime(), NOW.getTime() + 30 * DAY)
})

test('reminders at 7, 3 and 1 days before, each once; a missed day sends only the most urgent', () => {
  const at = (days: number) => new Date('2026-12-04T15:00:00Z').getTime() + days * DAY
  assert.equal(dueReminder(sub({ trialEndsAt: new Date(at(8)) }), NOW), null)
  assert.equal(dueReminder(sub({ trialEndsAt: new Date(at(7)) }), NOW), 7)
  assert.equal(dueReminder(sub({ trialEndsAt: new Date(at(7)), reminder7SentAt: NOW }), NOW), null)
  assert.equal(dueReminder(sub({ trialEndsAt: new Date(at(3)), reminder7SentAt: NOW }), NOW), 3)
  assert.equal(dueReminder(sub({ trialEndsAt: new Date(at(1)) }), NOW), 1)
  assert.equal(dueReminder(sub({ trialEndsAt: new Date(at(0)) }), NOW), null) // last day: no reminder
  assert.equal(dueReminder(sub({ status: 'ACTIVE', trialEndsAt: new Date(at(3)) }), NOW), null)
  // Sending the 1-day reminder also marks 7 and 3 (they were missed).
  const patch = reminderSentPatch(1, sub(), NOW)
  assert.deepEqual(patch, { reminder7SentAt: NOW, reminder3SentAt: NOW, reminder1SentAt: NOW })
  assert.deepEqual(reminderSentPatch(7, sub(), NOW), { reminder7SentAt: NOW })
})

test('trial due only when TRIALING and past its end', () => {
  assert.equal(isTrialDue(sub({ trialEndsAt: new Date(NOW.getTime() - 1) }), NOW), true)
  assert.equal(isTrialDue(sub(), NOW), false)
  assert.equal(isTrialDue(sub({ status: 'ACTIVE', trialEndsAt: new Date(0) }), NOW), false)
})

test('automatic extension: EMPRESA, once, not courtesy, only without relevant opportunities', () => {
  assert.equal(shouldAutoExtend(sub(), false), true)
  assert.equal(shouldAutoExtend(sub(), true), false)
  assert.equal(shouldAutoExtend(sub({ courtesy: true }), false), false)
  assert.equal(shouldAutoExtend(sub({ trialExtendedAt: NOW }), false), false)
  assert.equal(shouldAutoExtend(sub({ plan: 'SOCIO' }), false), false)
  const extended = expiryPatch(sub({ reminder1SentAt: NOW }), false, NOW)
  assert.equal(extended.trialExtendedAt, NOW)
  assert.equal(extended.trialEndsAt?.getTime(), NOW.getTime() + 7 * DAY)
  assert.equal(extended.reminder1SentAt, null)
  assert.equal(extended.status, undefined)
  assert.deepEqual(expiryPatch(sub({ courtesy: true }), false, NOW), { status: 'EXPIRED' })
  assert.deepEqual(expiryPatch(sub(), true, NOW), { status: 'EXPIRED' })
})

test('upgrade EMPRESA → SOCIO: trial at least 30 days from now; ACTIVE stays ACTIVE with a note', () => {
  const short = upgradePatch({ status: 'TRIALING', trialEndsAt: new Date(NOW.getTime() + 3 * DAY), notes: null }, NOW)
  assert.equal(short.plan, 'SOCIO')
  assert.equal(short.trialEndsAt?.getTime(), NOW.getTime() + 30 * DAY)
  const long = upgradePatch({ status: 'TRIALING', trialEndsAt: new Date(NOW.getTime() + 60 * DAY), notes: null }, NOW)
  assert.equal(long.trialEndsAt?.getTime(), NOW.getTime() + 60 * DAY)
  const active = upgradePatch({ status: 'ACTIVE', trialEndsAt: null, notes: 'previa' }, NOW)
  assert.equal(active.plan, 'SOCIO')
  assert.equal(active.status, undefined)
  assert.ok(active.notes?.startsWith('previa\n2026-12-04: pasó de EMPRESA a SOCIO'))
})

test('"Editar prueba": a new date resets reminders; EXPIRED → TRIALING only when the date is in the future', () => {
  const future = new Date(NOW.getTime() + 5 * DAY)
  assert.deepEqual(trialEndPatch({ status: 'EXPIRED' }, future, NOW), {
    trialEndsAt: future,
    reminder7SentAt: null,
    reminder3SentAt: null,
    reminder1SentAt: null,
    expiredNoticeSentAt: null,
    status: 'TRIALING',
  })
  const past = new Date(NOW.getTime() - DAY)
  assert.equal(trialEndPatch({ status: 'EXPIRED' }, past, NOW).status, undefined)
  assert.equal(trialEndPatch({ status: 'TRIALING' }, future, NOW).status, undefined)
})

test('"Prueba estándar desde hoy": 14 days EMPRESA, 30 days SOCIO / SOCIO_RED', () => {
  assert.equal(standardTrialEnd('EMPRESA', NOW).getTime(), NOW.getTime() + 14 * DAY)
  assert.equal(standardTrialEnd('SOCIO', NOW).getTime(), NOW.getTime() + 30 * DAY)
  assert.equal(standardTrialEnd('SOCIO_RED', NOW).getTime(), NOW.getTime() + 30 * DAY)
})
