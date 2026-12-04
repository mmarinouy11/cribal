// Run with: npm test (ts-node + Node's built-in test runner).

import assert from 'node:assert/strict'
import test from 'node:test'
import {
  decideCompanyAccess,
  type AccessPrincipal,
  type CompanyAccessFact,
  type CompanyRef,
  type MembershipFact,
} from '../decide-access'

const coA1: CompanyRef = { id: 'a1', organizationId: 'orgA' }
const coA2: CompanyRef = { id: 'a2', organizationId: 'orgA' }
const coB1: CompanyRef = { id: 'b1', organizationId: 'orgB' }
const noOrg: CompanyRef = { id: 'legacy', organizationId: null }

function principal(
  memberships: MembershipFact[] = [],
  companyAccesses: CompanyAccessFact[] = [],
  platformRole: AccessPrincipal['platformRole'] = 'USER'
): AccessPrincipal {
  return { platformRole, memberships, companyAccesses }
}

function member(
  role: MembershipFact['role'],
  scope: MembershipFact['scope'] = 'ALL',
  assignedCompanyIds: string[] = [],
  organizationId = 'orgA'
): MembershipFact {
  return { organizationId, role, scope, assignedCompanyIds }
}

test('OWNER manages every company of the org, never another org', () => {
  const p = principal([member('OWNER')])
  assert.equal(decideCompanyAccess(p, coA1), 'MANAGE')
  assert.equal(decideCompanyAccess(p, coA2), 'MANAGE')
  assert.equal(decideCompanyAccess(p, coB1), 'NONE')
})

test('ADMIN manages every company of the org, never another org', () => {
  const p = principal([member('ADMIN')])
  assert.equal(decideCompanyAccess(p, coA1), 'MANAGE')
  assert.equal(decideCompanyAccess(p, coA2), 'MANAGE')
  assert.equal(decideCompanyAccess(p, coB1), 'NONE')
})

test('OWNER/ADMIN are never limited by an ASSIGNED scope', () => {
  for (const role of ['OWNER', 'ADMIN'] as const) {
    const p = principal([member(role, 'ASSIGNED', [])])
    assert.equal(decideCompanyAccess(p, coA2), 'MANAGE')
  }
})

test('MEMBER with scope ALL manages every company of the org', () => {
  const p = principal([member('MEMBER', 'ALL')])
  assert.equal(decideCompanyAccess(p, coA1), 'MANAGE')
  assert.equal(decideCompanyAccess(p, coA2), 'MANAGE')
  assert.equal(decideCompanyAccess(p, coB1), 'NONE')
})

test('MEMBER with scope ASSIGNED: only the assigned companies', () => {
  const p = principal([member('MEMBER', 'ASSIGNED', ['a1'])])
  assert.equal(decideCompanyAccess(p, coA1), 'MANAGE') // assigned
  assert.equal(decideCompanyAccess(p, coA2), 'NONE') // same org, not assigned
  assert.equal(decideCompanyAccess(p, coB1), 'NONE')
})

test('an assignment id from another org does not grant access', () => {
  // Defense in depth: the DB rejects this, but the decision must not rely on it.
  const p = principal([member('MEMBER', 'ASSIGNED', ['b1'], 'orgA')])
  assert.equal(decideCompanyAccess(p, coB1), 'NONE')
})

test('VIEWER reads only that company', () => {
  const p = principal([], [{ companyId: 'a1', role: 'VIEWER' }])
  assert.equal(decideCompanyAccess(p, coA1), 'READ')
  assert.equal(decideCompanyAccess(p, coA2), 'NONE')
  assert.equal(decideCompanyAccess(p, coB1), 'NONE')
})

test('membership in another org gives nothing here', () => {
  const p = principal([member('OWNER', 'ALL', [], 'orgB')])
  assert.equal(decideCompanyAccess(p, coA1), 'NONE')
  assert.equal(decideCompanyAccess(p, coB1), 'MANAGE')
})

test('no memberships and no accesses → NONE', () => {
  const p = principal()
  for (const c of [coA1, coA2, coB1]) assert.equal(decideCompanyAccess(p, c), 'NONE')
})

test('company without an organization → NONE for everyone', () => {
  const p = principal([member('OWNER')], [{ companyId: 'legacy', role: 'VIEWER' }])
  assert.equal(decideCompanyAccess(p, noOrg), 'NONE')
})

test('platform ADMIN gets no implicit access (bypasses stay separate)', () => {
  const p = principal([], [], 'ADMIN')
  for (const c of [coA1, coB1, noOrg]) assert.equal(decideCompanyAccess(p, c), 'NONE')
  // And with a membership, exactly the membership's access — nothing more.
  const withOrg = principal([member('MEMBER', 'ASSIGNED', ['a1'])], [], 'ADMIN')
  assert.equal(decideCompanyAccess(withOrg, coA2), 'NONE')
})

test('the strongest grant wins: membership MANAGE beats VIEWER READ', () => {
  const p = principal([member('MEMBER', 'ALL')], [{ companyId: 'a1', role: 'VIEWER' }])
  assert.equal(decideCompanyAccess(p, coA1), 'MANAGE')
})

test('VIEWER on a company outside the member scope still reads it', () => {
  const p = principal(
    [member('MEMBER', 'ASSIGNED', ['a1'])],
    [{ companyId: 'a2', role: 'VIEWER' }]
  )
  assert.equal(decideCompanyAccess(p, coA2), 'READ')
})

test('memberships in several orgs are evaluated per company org', () => {
  const p = principal([
    member('MEMBER', 'ASSIGNED', ['a1'], 'orgA'),
    member('ADMIN', 'ALL', [], 'orgB'),
  ])
  assert.equal(decideCompanyAccess(p, coA1), 'MANAGE')
  assert.equal(decideCompanyAccess(p, coA2), 'NONE')
  assert.equal(decideCompanyAccess(p, coB1), 'MANAGE')
})
