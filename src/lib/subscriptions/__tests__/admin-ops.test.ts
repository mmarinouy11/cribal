// Run with: npm test (ts-node + Node's built-in test runner).

import assert from 'node:assert/strict'
import test from 'node:test'
import { addBillingPeriod, applyAdminOperation, montevideoEndOfDay, parseOperation } from '../admin-ops'
import type { SubscriptionFacts } from '../rules'

const DAY = 24 * 60 * 60 * 1000
const NOW = new Date('2026-12-04T13:00:00Z')
const sub = (over: Partial<SubscriptionFacts> = {}): SubscriptionFacts => ({
  plan: 'EMPRESA',
  status: 'TRIALING',
  trialEndsAt: new Date(NOW.getTime() + 2 * DAY),
  trialExtendedAt: null,
  activatedAt: null,
  courtesy: true,
  reminder7SentAt: NOW,
  reminder3SentAt: NOW,
  reminder1SentAt: null,
  expiredNoticeSentAt: null,
  ...over,
})
const patch = (s: SubscriptionFacts, op: Parameters<typeof applyAdminOperation>[1]) => {
  const r = applyAdminOperation(s, op, NOW)
  assert.ok(r.ok)
  return r.ok ? r.patch : {}
}

test('Activar: ACTIVE, activatedAt, period end +1 month / +1 year', () => {
  const monthly = patch(sub(), { op: 'activate', cycle: 'MONTHLY' })
  assert.equal(monthly.status, 'ACTIVE')
  assert.equal(monthly.activatedAt, NOW)
  assert.equal(monthly.currentPeriodEnd?.toISOString(), '2027-01-04T13:00:00.000Z')
  assert.equal(patch(sub(), { op: 'activate', cycle: 'ANNUAL' }).currentPeriodEnd?.toISOString(), '2027-12-04T13:00:00.000Z')
  assert.equal(addBillingPeriod(new Date('2027-01-31T12:00:00Z'), 'MONTHLY').toISOString(), '2027-02-28T12:00:00.000Z')
})

test('Extender prueba: from the current end when ahead, else from now; reminders reset', () => {
  const p = patch(sub(), { op: 'extend', days: 7 })
  assert.equal(p.trialEndsAt?.getTime(), NOW.getTime() + 9 * DAY)
  assert.equal(p.reminder7SentAt, null)
  assert.equal(p.reminder3SentAt, null)
  const expired = patch(sub({ status: 'EXPIRED', trialEndsAt: new Date(NOW.getTime() - 5 * DAY) }), { op: 'extend', days: 14 })
  assert.equal(expired.trialEndsAt?.getTime(), NOW.getTime() + 14 * DAY)
  assert.equal(expired.status, 'TRIALING')
})

test('Editar prueba: any date (end of that day in Montevideo), resets reminders, EXPIRED → TRIALING only if future', () => {
  const p = patch(sub({ status: 'EXPIRED', expiredNoticeSentAt: NOW }), { op: 'setTrialEnd', date: '2027-01-15' })
  assert.equal(p.trialEndsAt?.toISOString(), '2027-01-16T02:59:59.000Z')
  assert.equal(p.status, 'TRIALING')
  assert.equal(p.expiredNoticeSentAt, null)
  assert.equal(patch(sub({ status: 'EXPIRED' }), { op: 'setTrialEnd', date: '2026-11-01' }).status, undefined)
  const bad = applyAdminOperation(sub(), { op: 'setTrialEnd', date: '2027-02-30' }, NOW)
  assert.equal(bad.ok, false)
})

test('"Prueba estándar desde hoy": 14 days EMPRESA, 30 days SOCIO / SOCIO_RED', () => {
  assert.equal(patch(sub(), { op: 'standardTrial' }).trialEndsAt?.getTime(), NOW.getTime() + 14 * DAY)
  assert.equal(patch(sub({ plan: 'SOCIO' }), { op: 'standardTrial' }).trialEndsAt?.getTime(), NOW.getTime() + 30 * DAY)
  assert.equal(patch(sub({ plan: 'SOCIO_RED' }), { op: 'standardTrial' }).trialEndsAt?.getTime(), NOW.getTime() + 30 * DAY)
})

test('courtesy, plan, cancel and reactivate', () => {
  assert.deepEqual(patch(sub(), { op: 'setCourtesy', courtesy: false }), { courtesy: false })
  assert.deepEqual(patch(sub(), { op: 'changePlan', plan: 'SOCIO' }), { plan: 'SOCIO' })
  assert.deepEqual(patch(sub(), { op: 'cancel' }), { status: 'CANCELED', canceledAt: NOW, activationSource: 'MANUAL' })
  const back = patch(sub({ status: 'CANCELED', activatedAt: null }), { op: 'reactivate' })
  assert.equal(back.status, 'TRIALING')
  assert.equal(back.trialEndsAt?.getTime(), NOW.getTime() + 14 * DAY)
  assert.equal(back.reminder7SentAt, null)
  assert.deepEqual(patch(sub({ status: 'CANCELED', activatedAt: NOW }), { op: 'reactivate' }), {
    status: 'ACTIVE',
    canceledAt: null,
    activationSource: 'MANUAL',
  })
})

test('operations from the client are validated', () => {
  assert.deepEqual(parseOperation({ op: 'extend', days: 14 }), { op: 'extend', days: 14 })
  assert.equal(parseOperation({ op: 'extend', days: 99 }), null)
  assert.equal(parseOperation({ op: 'activate', cycle: 'WEEKLY' }), null)
  assert.equal(parseOperation({ op: 'changePlan', plan: 'GRATIS' }), null)
  assert.equal(parseOperation({ op: 'setTrialEnd', date: 'mañana' }), null)
  assert.equal(parseOperation({ op: 'drop table' }), null)
  assert.equal(parseOperation(null), null)
  assert.equal(montevideoEndOfDay('2027-03-04')?.toISOString(), '2027-03-05T02:59:59.000Z')
})
