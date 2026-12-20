// Run with: npm test (ts-node + Node's built-in test runner).

import assert from 'node:assert/strict'
import test from 'node:test'
import {
  addCompanyDecision,
  canAddCompany,
  COMPANY_LIMIT_MESSAGE,
  extraClientNotice,
  planStateFor,
  planStatusLabel,
  READ_ONLY_MESSAGE,
  trialTerms,
  type PlanState,
} from '../plans'

const NOW = new Date('2026-12-04T15:00:00Z')
const FUTURE = new Date('2026-12-20T15:00:00Z')
const PAST = new Date('2026-12-01T15:00:00Z')
const state = (plan: PlanState['plan'], status: PlanState['status'], trialEndsAt: Date | null = FUTURE): PlanState => ({
  plan,
  status,
  trialEndsAt,
})

test('EMPRESA: only its first company (the second one means upgrading)', () => {
  assert.equal(canAddCompany(state('EMPRESA', 'TRIALING'), 0, NOW), true)
  const d = addCompanyDecision(state('EMPRESA', 'ACTIVE'), 1, NOW)
  assert.equal(d.allowed, false)
  assert.equal(d.allowed === false && d.reason, 'UPGRADE')
})

test('SOCIO trialing: up to 5, blocked at the 6th with the trial message', () => {
  for (const n of [0, 4]) assert.equal(canAddCompany(state('SOCIO', 'TRIALING'), n, NOW), true)
  assert.deepEqual(addCompanyDecision(state('SOCIO', 'TRIALING'), 5, NOW), {
    allowed: false,
    reason: 'LIMIT',
    message: COMPANY_LIMIT_MESSAGE,
  })
})

test('SOCIO active: 5 included, more allowed with the extra-client notice', () => {
  assert.deepEqual(addCompanyDecision(state('SOCIO', 'ACTIVE', null), 4, NOW), { allowed: true, notice: null })
  assert.deepEqual(addCompanyDecision(state('SOCIO', 'ACTIVE', null), 5, NOW), {
    allowed: true,
    notice: 'Cada cliente extra cuesta USD 15 + IVA/mes.',
  })
  assert.equal(extraClientNotice(), 'Cada cliente extra cuesta USD 15 + IVA/mes.')
})

test('SOCIO_RED: unlimited', () => {
  assert.equal(canAddCompany(state('SOCIO_RED', 'ACTIVE', null), 500, NOW), true)
})

test('read-only (trial over, EXPIRED, CANCELED): no companies at all', () => {
  for (const s of [state('SOCIO', 'TRIALING', PAST), state('SOCIO_RED', 'EXPIRED'), state('EMPRESA', 'CANCELED')]) {
    assert.deepEqual(addCompanyDecision(s, 0, NOW), { allowed: false, reason: 'READ_ONLY', message: READ_ONLY_MESSAGE })
  }
})

test('plan state fallback for legacy organizations without subscription', () => {
  assert.deepEqual(planStateFor(null, 'RED'), { plan: 'SOCIO_RED', status: 'TRIALING', trialEndsAt: null })
})

test('labels', () => {
  assert.equal(planStatusLabel(state('SOCIO', 'TRIALING'), NOW), 'Socio · prueba')
  assert.equal(planStatusLabel({ ...state('EMPRESA', 'TRIALING'), courtesy: true }, NOW), 'Empresa · cortesía')
  assert.equal(planStatusLabel(state('SOCIO_RED', 'ACTIVE'), NOW), 'Socio Red · activo')
})

test('labels match the banner: courtesy vs trial, running vs ended', () => {
  const courtesy = (s: PlanState) => ({ ...s, courtesy: true })
  assert.equal(planStatusLabel(courtesy(state('EMPRESA', 'TRIALING')), NOW), 'Empresa · cortesía')
  assert.equal(planStatusLabel(courtesy(state('EMPRESA', 'EXPIRED', PAST)), NOW), 'Empresa · cortesía terminada')
  assert.equal(planStatusLabel(courtesy(state('SOCIO', 'EXPIRED', PAST)), NOW), 'Socio · cortesía terminada')
  assert.equal(planStatusLabel(state('EMPRESA', 'EXPIRED', PAST), NOW), 'Empresa · prueba terminada')
  // Trial date passed before the daily job stored EXPIRED: already "terminada".
  assert.equal(planStatusLabel(state('SOCIO', 'TRIALING', PAST), NOW), 'Socio · prueba terminada')
  assert.equal(planStatusLabel(courtesy(state('SOCIO', 'TRIALING', PAST)), NOW), 'Socio · cortesía terminada')
  assert.equal(planStatusLabel(state('SOCIO', 'CANCELED'), NOW), 'Socio · cancelado')
  assert.equal(trialTerms(true).endedSentence, 'Terminó tu período de cortesía')
  assert.equal(trialTerms(false).endedSentence, 'Tu prueba terminó')
})
