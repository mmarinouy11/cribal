// Run with: npm test (ts-node + Node's built-in test runner).

import assert from 'node:assert/strict'
import test from 'node:test'
import {
  companyCapabilities,
  type AccessPrincipal,
  type Capability,
  type CompanyRef,
  type MembershipFact,
} from '../decide-access'
import {
  authorizeCompany,
  platformAdminViewCompany,
  requireOrgRole,
  scopedWhere,
  systemCompanyScope,
} from '../guards'
import { ForbiddenError } from '../errors'

const a1: CompanyRef = { id: 'a1', organizationId: 'orgA' }
const a2: CompanyRef = { id: 'a2', organizationId: 'orgA' }
const b1: CompanyRef = { id: 'b1', organizationId: 'orgB' }
const noOrg: CompanyRef = { id: 'x', organizationId: null }

function p(
  memberships: MembershipFact[] = [],
  viewerOf: string[] = [],
  platformRole: AccessPrincipal['platformRole'] = 'USER'
): AccessPrincipal {
  return {
    platformRole,
    memberships,
    companyAccesses: viewerOf.map((companyId) => ({ companyId, role: 'VIEWER' as const })),
  }
}
const m = (
  role: MembershipFact['role'],
  scope: MembershipFact['scope'] = 'ALL',
  assigned: string[] = [],
  org = 'orgA'
): MembershipFact => ({ organizationId: org, role, scope, assignedCompanyIds: assigned })

function caps(principal: AccessPrincipal, company: CompanyRef): Capability[] {
  return [...companyCapabilities(principal, company)].sort()
}

// --- capability matrix -------------------------------------------------------

test('OWNER and ADMIN: READ + MANAGE_COMPANY + MANAGE_ORG on every org company', () => {
  for (const role of ['OWNER', 'ADMIN'] as const) {
    for (const c of [a1, a2]) {
      assert.deepEqual(caps(p([m(role)]), c), ['MANAGE_COMPANY', 'MANAGE_ORG', 'READ'])
    }
    assert.deepEqual(caps(p([m(role, 'ASSIGNED', [])]), a2), ['MANAGE_COMPANY', 'MANAGE_ORG', 'READ'])
    assert.deepEqual(caps(p([m(role)]), b1), [])
  }
})

test('MEMBER ALL: READ + MANAGE_COMPANY, never MANAGE_ORG', () => {
  assert.deepEqual(caps(p([m('MEMBER')]), a1), ['MANAGE_COMPANY', 'READ'])
  assert.deepEqual(caps(p([m('MEMBER')]), b1), [])
})

test('MEMBER ASSIGNED: only on assigned companies', () => {
  const pr = p([m('MEMBER', 'ASSIGNED', ['a1'])])
  assert.deepEqual(caps(pr, a1), ['MANAGE_COMPANY', 'READ'])
  assert.deepEqual(caps(pr, a2), [])
})

test('VIEWER: READ only, on that company only', () => {
  assert.deepEqual(caps(p([], ['a1']), a1), ['READ'])
  assert.deepEqual(caps(p([], ['a1']), a2), [])
})

test('no org, no memberships, platform ADMIN alone → no capabilities', () => {
  assert.deepEqual(caps(p([m('OWNER')], ['x']), noOrg), [])
  assert.deepEqual(caps(p(), a1), [])
  assert.deepEqual(caps(p([], [], 'ADMIN'), a1), [])
})

// --- authorizeCompany / CompanyScope -----------------------------------------

test('authorizeCompany mints a scope only when the capability is held', () => {
  const scope = authorizeCompany(p([m('MEMBER')]), a1, 'MANAGE_COMPANY')
  assert.equal(scope.companyId, 'a1')
  assert.equal(scope.capability, 'MANAGE_COMPANY')
  assert.equal(scope.viaPlatformAdmin, false)
  assert.throws(() => authorizeCompany(p([m('MEMBER')]), a1, 'MANAGE_ORG'), ForbiddenError)
  assert.throws(() => authorizeCompany(p([], ['a1']), a1, 'MANAGE_COMPANY'), ForbiddenError)
  assert.throws(() => authorizeCompany(p([m('OWNER')]), b1, 'READ'), ForbiddenError)
  assert.throws(() => authorizeCompany(p([m('OWNER')]), null, 'READ'), ForbiddenError)
})

test('scopedWhere adds the verified companyId and extra cannot override it', () => {
  const scope = authorizeCompany(p([m('OWNER')]), a1, 'READ')
  assert.deepEqual(scopedWhere(scope), { companyId: 'a1' })
  assert.deepEqual(scopedWhere(scope, { id: 'o1', status: 'NUEVA' }), {
    id: 'o1',
    status: 'NUEVA',
    companyId: 'a1',
  })
  const sneaky = { id: 'o1', companyId: 'b1' }
  assert.equal(scopedWhere(scope, sneaky).companyId, 'a1')
})

// --- requireOrgRole -------------------------------------------------------------

test('requireOrgRole: the role must match in THAT organization', () => {
  const pr = p([m('ADMIN', 'ALL', [], 'orgA'), m('MEMBER', 'ALL', [], 'orgB')])
  assert.equal(requireOrgRole(pr, 'orgA', ['OWNER', 'ADMIN']).role, 'ADMIN')
  assert.throws(() => requireOrgRole(pr, 'orgB', ['OWNER', 'ADMIN']), ForbiddenError)
  assert.throws(() => requireOrgRole(pr, 'orgC', ['OWNER', 'ADMIN', 'MEMBER']), ForbiddenError)
  assert.throws(() => requireOrgRole(p([], [], 'ADMIN'), 'orgA', ['OWNER']), ForbiddenError)
})

// --- platform admin + system scopes --------------------------------------------

test('platformAdminViewCompany: platform ADMIN only, always read-only', () => {
  const staff = p([], [], 'ADMIN')
  const scope = platformAdminViewCompany(staff, 'b1')
  assert.ok(scope)
  assert.equal(scope?.companyId, 'b1')
  assert.equal(scope?.capability, 'READ')
  assert.equal(scope?.viaPlatformAdmin, true)
  assert.equal(platformAdminViewCompany(staff, undefined), null)
  assert.equal(platformAdminViewCompany(staff, ''), null)
})

test('org OWNER/ADMIN never inherit the platform bypass', () => {
  for (const role of ['OWNER', 'ADMIN'] as const) {
    assert.equal(platformAdminViewCompany(p([m(role)]), 'b1'), null)
  }
})

test('systemCompanyScope requires an id and a documented reason', () => {
  assert.equal(systemCompanyScope('a1', 'pipeline run').companyId, 'a1')
  assert.throws(() => systemCompanyScope('', 'pipeline run'))
  assert.throws(() => systemCompanyScope('a1', ''))
})
