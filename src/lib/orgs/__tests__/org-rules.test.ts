// Run with: npm test (ts-node + Node's built-in test runner).

import assert from 'node:assert/strict'
import test from 'node:test'
import type { AccessPrincipal, MembershipFact } from '../../authz/decide-access'
import { ForbiddenError } from '../../authz/errors'
import { ActionError } from '../../authz/action-result'
import { authorizeAddCompany, authorizeUpgradeToSocio } from '../org-rules'
import { upgradeOfferText, type PlanState } from '../../plans'

function principal(memberships: MembershipFact[], viewerOf: string[] = []): AccessPrincipal {
  return {
    platformRole: 'USER',
    memberships,
    companyAccesses: viewerOf.map((companyId) => ({ companyId, role: 'VIEWER' as const })),
  }
}
const member = (role: MembershipFact['role'], organizationId = 'orgA'): MembershipFact => ({
  organizationId,
  role,
  scope: 'ALL',
  assignedCompanyIds: [],
})

const socio = { id: 'orgA', kind: 'SOCIO' as const }
const empresa = { id: 'orgA', kind: 'EMPRESA' as const }
const NOW = new Date('2026-12-04T15:00:00Z')
const trial = (plan: PlanState['plan']): PlanState => ({
  plan,
  status: 'TRIALING',
  trialEndsAt: new Date('2026-12-30T15:00:00Z'),
})

test('createCompanyForOrganization authorization: OWNER and ADMIN may add while under the limit', () => {
  for (const role of ['OWNER', 'ADMIN'] as const) {
    assert.doesNotThrow(() => authorizeAddCompany(principal([member(role)]), socio, trial('SOCIO'), 4, NOW))
  }
  assert.doesNotThrow(() => authorizeAddCompany(principal([member('OWNER')]), empresa, trial('EMPRESA'), 0, NOW))
})

test('MEMBER (any scope), VIEWER and other organizations are rejected', () => {
  assert.throws(() => authorizeAddCompany(principal([member('MEMBER')]), socio, trial('SOCIO'), 0, NOW), ForbiddenError)
  assert.throws(() => authorizeAddCompany(principal([], ['c1']), socio, trial('SOCIO'), 0, NOW), ForbiddenError)
  assert.throws(() => authorizeAddCompany(principal([member('OWNER', 'orgB')]), socio, trial('SOCIO'), 0, NOW), ForbiddenError)
  const staff: AccessPrincipal = { platformRole: 'ADMIN', memberships: [], companyAccesses: [] }
  assert.throws(() => authorizeAddCompany(staff, socio, trial('SOCIO'), 0, NOW), ForbiddenError)
})

test('read-only subscriptions cannot add companies', () => {
  assert.throws(
    () =>
      authorizeAddCompany(principal([member('OWNER')]), socio, { plan: 'SOCIO', status: 'EXPIRED', trialEndsAt: null }, 0, NOW),
    (e: unknown) => e instanceof ActionError && e.message === 'Tu prueba terminó. Activá tu plan para seguir.'
  )
})

test('over the plan limit is rejected with the trial message', () => {
  assert.throws(
    () => authorizeAddCompany(principal([member('OWNER')]), socio, trial('SOCIO'), 5, NOW),
    (e: unknown) =>
      e instanceof ActionError &&
      e.code === 'INVALID' &&
      e.message === 'Con la prueba podés tener hasta 5 clientes. Escribinos para sumar más.'
  )
  assert.throws(
    () => authorizeAddCompany(principal([member('OWNER')]), empresa, trial('EMPRESA'), 1, NOW),
    (e: unknown) => e instanceof ActionError && e.message.includes('plan Socio')
  )
})

// ---------------------------------------------------------------------------
// EMPRESA → SOCIO upgrade
// ---------------------------------------------------------------------------

test('upgrade: only the OWNER, only from EMPRESA', () => {
  assert.doesNotThrow(() => authorizeUpgradeToSocio(principal([member('OWNER')]), empresa))
  for (const role of ['ADMIN', 'MEMBER'] as const) {
    assert.throws(() => authorizeUpgradeToSocio(principal([member(role)]), empresa), ForbiddenError)
  }
  assert.throws(() => authorizeUpgradeToSocio(principal([member('OWNER', 'orgB')]), empresa), ForbiddenError)
  for (const kind of ['SOCIO', 'RED'] as const) {
    assert.throws(
      () => authorizeUpgradeToSocio(principal([member('OWNER')]), { id: 'orgA', kind }),
      (e: unknown) => e instanceof ActionError && e.code === 'INVALID'
    )
  }
})

test('upgrade offer comes from the Socio plan', () => {
  assert.equal(
    upgradeOfferText(),
    'Para gestionar más de una empresa pasás al plan Socio: USD 99 + IVA/mes con 5 clientes, 30 días de prueba gratis.'
  )
})
