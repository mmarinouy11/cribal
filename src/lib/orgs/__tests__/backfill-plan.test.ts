// Run with: npm test (ts-node + Node's built-in test runner).

import assert from 'node:assert/strict'
import test from 'node:test'
import {
  planOrganizationBackfill,
  projectVerification,
  verifyOrganizationBackfill,
  type BackfillCompany,
  type BackfillUser,
} from '../backfill-plan'

const companies: BackfillCompany[] = [
  { id: 'c1', companyName: 'Tenarai', organizationId: null },
  { id: 'c2', companyName: 'RR Etiquetas', organizationId: null },
  { id: 'c3', companyName: 'Sin usuarios', organizationId: null },
]
const users: BackfillUser[] = [
  { id: 'admin', email: 'staff@cribal.uy', companyId: 'c1' }, // platform ADMIN: same treatment
  { id: 'u2', email: 'ana@rr.uy', companyId: 'c2' },
  { id: 'u3', email: 'beto@rr.uy', companyId: 'c2' },
]

test('fresh database: one org per company and one OWNER membership per user', () => {
  const plan = planOrganizationBackfill(companies, users, [])
  assert.deepEqual(
    plan.organizations.map((o) => [o.companyId, o.name]),
    [
      ['c1', 'Tenarai'],
      ['c2', 'RR Etiquetas'],
      ['c3', 'Sin usuarios'], // a company without users still gets its org
    ]
  )
  assert.equal(plan.memberships.length, 3)
  assert.ok(plan.memberships.every((m) => m.organizationId === null)) // orgs created by this plan
})

test('fully backfilled database: empty plan (idempotent) and verification OK', () => {
  const done = companies.map((c) => ({ ...c, organizationId: `org-${c.id}` }))
  const memberships = users.map((u) => ({ userId: u.id, organizationId: `org-${u.companyId}` }))
  const plan = planOrganizationBackfill(done, users, memberships)
  assert.equal(plan.organizations.length, 0)
  assert.equal(plan.memberships.length, 0)

  const v = verifyOrganizationBackfill(done, users, memberships, 3)
  assert.deepEqual(v, {
    companiesTotal: 3,
    companiesWithOrg: 3,
    companiesWithoutOrg: 0,
    usersWithCompany: 3,
    usersWithMatchingMembership: 3,
    usersMissingMembership: 0,
    organizations: 3,
    memberships: 3,
    ok: true,
  })
})

test('partial run: only the missing memberships are planned', () => {
  const done = companies.map((c) => ({ ...c, organizationId: `org-${c.id}` }))
  const memberships = [{ userId: 'admin', organizationId: 'org-c1' }]
  const plan = planOrganizationBackfill(done, users, memberships)
  assert.equal(plan.organizations.length, 0)
  assert.deepEqual(
    plan.memberships.map((m) => [m.userId, m.organizationId]),
    [
      ['u2', 'org-c2'],
      ['u3', 'org-c2'],
    ]
  )
})

test('a membership in a DIFFERENT org does not count as the matching one', () => {
  const done = companies.map((c) => ({ ...c, organizationId: `org-${c.id}` }))
  const memberships = [{ userId: 'u2', organizationId: 'org-c1' }] // wrong org
  const v = verifyOrganizationBackfill(done, users, memberships, 3)
  assert.equal(v.usersWithMatchingMembership, 0)
  assert.equal(v.usersMissingMembership, 3)
  assert.equal(v.ok, false)
})

test('verification before backfill reports everything missing', () => {
  const v = verifyOrganizationBackfill(companies, users, [], 0)
  assert.equal(v.companiesWithoutOrg, 3)
  assert.equal(v.usersMissingMembership, 3)
  assert.equal(v.ok, false)
})

test('projected verification after the plan is OK', () => {
  const plan = planOrganizationBackfill(companies, users, [])
  const v = projectVerification(companies, users, [], 0, plan)
  assert.equal(v.ok, true)
  assert.equal(v.organizations, 3)
  assert.equal(v.memberships, 3)
})
