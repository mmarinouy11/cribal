// Run with: npm test (ts-node + Node's built-in test runner).

import assert from 'node:assert/strict'
import test from 'node:test'
import { choosePlanNotice, plansHref } from '../plan-access'
import { sidebarNavItems } from '@/lib/navigation/sidebar-nav'

const NOW = new Date('2026-12-18T13:00:00Z') // 10:00 Montevideo
const days = (n: number) => new Date(NOW.getTime() + n * 86_400_000)
const base = { billingEnabled: true, canManage: true, hasOpenBillingSubscription: false, now: NOW }
const trial = (n: number, courtesy = false) => ({ status: 'TRIALING' as const, trialEndsAt: days(n), courtesy })

test('"Ver planes" goes to /plan with card billing on (managers), else to the price page', () => {
  assert.equal(plansHref(true, true), '/plan')
  assert.equal(plansHref(false, true), '/precios')
  assert.equal(plansHref(true, false), '/precios')
})

test('tablero notice: trial or courtesy within 7 days and no card subscription → "Elegir plan" → /plan', () => {
  assert.deepEqual(choosePlanNotice({ ...base, sub: trial(7) }), {
    message: 'En 7 días termina tu prueba. Elegí tu plan para seguir recibiendo oportunidades sin cortes.',
    href: '/plan',
  })
  assert.equal(choosePlanNotice({ ...base, sub: trial(1, true) })?.message.startsWith('Mañana termina tu período de cortesía'), true)
  assert.equal(choosePlanNotice({ ...base, sub: trial(0) })?.message.startsWith('Hoy termina tu prueba'), true)
})

test('tablero notice: none with more than 7 days, a card subscription, billing off, a non-manager or an active plan', () => {
  assert.equal(choosePlanNotice({ ...base, sub: trial(8) }), null)
  assert.equal(choosePlanNotice({ ...base, sub: trial(3), hasOpenBillingSubscription: true }), null)
  assert.equal(choosePlanNotice({ ...base, sub: trial(3), billingEnabled: false }), null)
  assert.equal(choosePlanNotice({ ...base, sub: trial(3), canManage: false }), null)
  assert.equal(choosePlanNotice({ ...base, sub: { status: 'ACTIVE', trialEndsAt: null, courtesy: false } }), null)
  assert.equal(choosePlanNotice({ ...base, sub: null }), null)
})

test('sidebar: "Plan y facturación" for the organization\'s managers with card billing on', () => {
  const has = (canManageOrg: boolean, billingEnabled: boolean) =>
    sidebarNavItems({ isPlatformAdmin: false, canManageOrg, adminView: false, billingEnabled }).some((i) => i.href === '/plan')
  assert.equal(has(true, true), true)
  assert.equal(has(true, false), false)
  assert.equal(has(false, true), false)
})
