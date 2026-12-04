// Run with: npm test (ts-node + Node's built-in test runner).

import assert from 'node:assert/strict'
import test from 'node:test'
import {
  buildRequestContext,
  resolveActiveCompanyId,
  type ContextUserRow,
} from '../context-core'
import { ForbiddenError, UnauthorizedError } from '../errors'

const owner: ContextUserRow = {
  id: 'u1',
  role: 'USER',
  memberships: [{ organizationId: 'orgA', role: 'OWNER', scope: 'ALL', assignedCompanies: [] }],
  companyAccesses: [],
}

test('no session → Unauthorized', () => {
  assert.throws(() => buildRequestContext(null, owner), UnauthorizedError)
  assert.throws(() => buildRequestContext({ userId: '', companyHint: null }, owner), UnauthorizedError)
})

test('session for a user that no longer exists → Unauthorized', () => {
  assert.throws(() => buildRequestContext({ userId: 'u1', companyHint: 'a1' }, null), UnauthorizedError)
})

test('a DB row for a different user id is never accepted', () => {
  assert.throws(
    () => buildRequestContext({ userId: 'u2', companyHint: 'a1' }, owner),
    UnauthorizedError
  )
})

test('context comes from the DB row: platform role, memberships, assignments', () => {
  const row: ContextUserRow = {
    id: 'u1',
    role: 'ADMIN',
    memberships: [
      { organizationId: 'orgA', role: 'MEMBER', scope: 'ASSIGNED', assignedCompanies: [{ companyId: 'a1' }] },
    ],
    companyAccesses: [{ companyId: 'b1', role: 'VIEWER' }],
  }
  const ctx = buildRequestContext({ userId: 'u1', companyHint: 'a1' }, row)
  assert.deepEqual(ctx, {
    userId: 'u1',
    platformRole: 'ADMIN',
    companyHint: 'a1',
    memberships: [{ organizationId: 'orgA', role: 'MEMBER', scope: 'ASSIGNED', assignedCompanyIds: ['a1'] }],
    companyAccesses: [{ companyId: 'b1', role: 'VIEWER' }],
  })
})

test('active company: the hint is accepted only when access is verified', () => {
  const ctx = buildRequestContext({ userId: 'u1', companyHint: 'a1' }, owner)
  assert.equal(resolveActiveCompanyId(ctx, { id: 'a1', organizationId: 'orgA' }), 'a1')
})

test('active company: hint of another org → Forbidden', () => {
  const ctx = buildRequestContext({ userId: 'u1', companyHint: 'b1' }, owner)
  assert.throws(() => resolveActiveCompanyId(ctx, { id: 'b1', organizationId: 'orgB' }), ForbiddenError)
})

test('active company: missing hint, deleted company or mismatched row → Forbidden', () => {
  const noHint = buildRequestContext({ userId: 'u1', companyHint: null }, owner)
  assert.throws(() => resolveActiveCompanyId(noHint, { id: 'a1', organizationId: 'orgA' }), ForbiddenError)
  const ctx = buildRequestContext({ userId: 'u1', companyHint: 'a1' }, owner)
  assert.throws(() => resolveActiveCompanyId(ctx, null), ForbiddenError)
  assert.throws(() => resolveActiveCompanyId(ctx, { id: 'other', organizationId: 'orgA' }), ForbiddenError)
})

test('active company: platform ADMIN without membership gets no implicit access', () => {
  const staff = buildRequestContext(
    { userId: 's', companyHint: 'a1' },
    { id: 's', role: 'ADMIN', memberships: [], companyAccesses: [] }
  )
  assert.throws(() => resolveActiveCompanyId(staff, { id: 'a1', organizationId: 'orgA' }), ForbiddenError)
})
