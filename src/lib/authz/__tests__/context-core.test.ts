// Run with: npm test (ts-node + Node's built-in test runner).

import assert from 'node:assert/strict'
import test from 'node:test'
import {
  accessibleCompanies,
  buildRequestContext,
  canManageActive,
  resolveActiveCompany,
  resolveDashboardScope,
  type CompanyOption,
  type CompanySelection,
  type ContextUserRow,
} from '../context-core'
import { UnauthorizedError } from '../errors'
import { pathAfterAdminView, pathAfterSwitch } from '../../company/switch-path'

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
    selection: { companyId: null, adminViewCompanyId: null },
  })
})

// ---------------------------------------------------------------------------
// Active company (M3): cookies are untrusted, always re-verified.
// ---------------------------------------------------------------------------

const a1: CompanyOption = { id: 'a1', name: 'Zeta SA', organizationId: 'orgA' }
const a2: CompanyOption = { id: 'a2', name: 'Alfa SA', organizationId: 'orgA' }
const b1: CompanyOption = { id: 'b1', name: 'Beta SA', organizationId: 'orgB' }

function ctxWith(row: ContextUserRow, selection: Partial<CompanySelection>, hint: string | null = null) {
  return buildRequestContext({ userId: row.id, companyHint: hint }, row, {
    companyId: null,
    adminViewCompanyId: null,
    ...selection,
  })
}

test('accessible companies: only verified ones, hinted company first, then by name', () => {
  const ctx = ctxWith(owner, {}, 'a1')
  assert.deepEqual(accessibleCompanies(ctx, [b1, a2, a1, a2]).map((c) => c.id), ['a1', 'a2'])
  const noHint = ctxWith(owner, {})
  assert.deepEqual(accessibleCompanies(noHint, [a1, a2]).map((c) => c.id), ['a2', 'a1'])
})

test('active company: a valid cookie is honoured', () => {
  const ctx = ctxWith(owner, { companyId: 'a1' })
  const active = resolveActiveCompany(ctx, accessibleCompanies(ctx, [a1, a2]), null)
  assert.equal(active?.companyId, 'a1')
  assert.equal(active?.mode, 'MEMBER')
  assert.equal(canManageActive(active), true)
})

test('active company: with 2+ companies, a cookie without access, missing or garbage → "Todas" (no single active)', () => {
  for (const companyId of ['b1', null, 'garbage', '__all__']) {
    const ctx = ctxWith(owner, { companyId }, 'a1')
    const accessible = accessibleCompanies(ctx, [a1, a2, b1])
    assert.equal(resolveActiveCompany(ctx, accessible, null), null)
    assert.deepEqual(resolveDashboardScope(ctx, accessible, null), { kind: 'all', companyIds: ['a1', 'a2'] })
  }
})

test('active company: a single accessible company is always the active one', () => {
  for (const companyId of [null, 'garbage', '__all__']) {
    const ctx = ctxWith(owner, { companyId })
    assert.equal(resolveActiveCompany(ctx, accessibleCompanies(ctx, [a1]), null)?.companyId, 'a1')
  }
})

test('active company: no accessible company → null (pages show NoAccess)', () => {
  const ctx = ctxWith(owner, { companyId: 'b1' })
  assert.equal(resolveActiveCompany(ctx, accessibleCompanies(ctx, [b1]), null), null)
})

test('active company: a VIEWER company is active but not manageable', () => {
  const viewer: ContextUserRow = { id: 'v', role: 'USER', memberships: [], companyAccesses: [{ companyId: 'b1', role: 'VIEWER' }] }
  const ctx = ctxWith(viewer, {})
  const active = resolveActiveCompany(ctx, accessibleCompanies(ctx, [b1]), null)
  assert.equal(active?.companyId, 'b1')
  assert.equal(canManageActive(active), false)
})

test('active company: platform ADMIN without membership gets no implicit access', () => {
  const staff: ContextUserRow = { id: 's', role: 'ADMIN', memberships: [], companyAccesses: [] }
  const ctx = ctxWith(staff, { companyId: 'a1' })
  assert.equal(resolveActiveCompany(ctx, accessibleCompanies(ctx, [a1]), null), null)
})

test('switching company: detail pages go back to their list, other pages stay', () => {
  assert.equal(pathAfterSwitch('/oportunidades/abc'), '/oportunidades')
  assert.equal(pathAfterSwitch('/nichos/x/y'), '/nichos')
  assert.equal(pathAfterSwitch('/ejecuciones/r1'), '/ejecuciones')
  assert.equal(pathAfterSwitch('/oportunidades'), null)
  assert.equal(pathAfterSwitch('/tablero'), null)
})

test('entering the admin view from /admin lands on /tablero (/admin ends the view)', () => {
  assert.equal(pathAfterAdminView('/admin'), '/tablero')
  assert.equal(pathAfterAdminView('/oportunidades/abc'), '/oportunidades')
  assert.equal(pathAfterAdminView('/nichos'), null)
})

// ---------------------------------------------------------------------------
// Platform-admin "ver como" (M3): read-only, verified on every request.
// ---------------------------------------------------------------------------

const staffOwner: ContextUserRow = {
  id: 's',
  role: 'ADMIN',
  memberships: [{ organizationId: 'orgA', role: 'OWNER', scope: 'ALL', assignedCompanies: [] }],
  companyAccesses: [],
}

test('admin view: platform ADMIN + existing company → read-only view of that company', () => {
  const ctx = ctxWith(staffOwner, { companyId: 'a1', adminViewCompanyId: 'b1' })
  const active = resolveActiveCompany(ctx, accessibleCompanies(ctx, [a1]), b1)
  assert.equal(active?.companyId, 'b1')
  assert.equal(active?.mode, 'ADMIN_VIEW')
  assert.deepEqual([...(active?.capabilities ?? [])], ['READ'])
  assert.equal(canManageActive(active), false)
})

test('admin view: stays read-only even on a company the admin also owns', () => {
  const ctx = ctxWith(staffOwner, { adminViewCompanyId: 'a1' })
  const active = resolveActiveCompany(ctx, accessibleCompanies(ctx, [a1]), a1)
  assert.equal(active?.mode, 'ADMIN_VIEW')
  assert.equal(canManageActive(active), false)
})

test('admin view: ignored for a non-admin (falls back to own companies)', () => {
  const ctx = ctxWith(owner, { adminViewCompanyId: 'b1' })
  const active = resolveActiveCompany(ctx, accessibleCompanies(ctx, [a1]), b1)
  assert.equal(active?.companyId, 'a1')
  assert.equal(active?.mode, 'MEMBER')
})

test('admin view: a deleted or mismatched company row is ignored', () => {
  const ctx = ctxWith(staffOwner, { adminViewCompanyId: 'gone' })
  assert.equal(resolveActiveCompany(ctx, accessibleCompanies(ctx, [a1]), null)?.mode, 'MEMBER')
  assert.equal(resolveActiveCompany(ctx, accessibleCompanies(ctx, [a1]), b1)?.companyId, 'a1')
})

// ---------------------------------------------------------------------------
// Dashboard scope (M6): "Todas mis empresas"
// ---------------------------------------------------------------------------

const c1: CompanyOption = { id: 'c1', name: 'Uno', organizationId: 'orgA' }
const c2: CompanyOption = { id: 'c2', name: 'Dos', organizationId: 'orgA' }
const c3: CompanyOption = { id: 'c3', name: 'Tres', organizationId: 'orgA' }
const other: CompanyOption = { id: 'x1', name: 'Otra', organizationId: 'orgX' }
const ALL = [c1, c2, c3, other]

function scopeFor(row: ContextUserRow, companyId: string | null, adminViewCompanyId: string | null = null, adminRow: CompanyOption | null = null) {
  const ctx = ctxWith(row, { companyId, adminViewCompanyId })
  return resolveDashboardScope(ctx, accessibleCompanies(ctx, ALL), adminRow)
}
const m = (role: 'OWNER' | 'ADMIN' | 'MEMBER', scope: 'ALL' | 'ASSIGNED' = 'ALL', assigned: string[] = []) => ({
  organizationId: 'orgA',
  role,
  scope,
  assignedCompanies: assigned.map((companyId) => ({ companyId })),
})

test('scope "all": OWNER, ADMIN and MEMBER ALL see every company of their org', () => {
  for (const role of ['OWNER', 'ADMIN', 'MEMBER'] as const) {
    const row: ContextUserRow = { id: 'u', role: 'USER', memberships: [m(role)], companyAccesses: [] }
    assert.deepEqual(scopeFor(row, '__all__'), { kind: 'all', companyIds: ['c2', 'c3', 'c1'] })
  }
})

test('scope "all": MEMBER ASSIGNED sees only the assigned companies', () => {
  const row: ContextUserRow = { id: 'u', role: 'USER', memberships: [m('MEMBER', 'ASSIGNED', ['c1', 'c3'])], companyAccesses: [] }
  assert.deepEqual(scopeFor(row, null), { kind: 'all', companyIds: ['c3', 'c1'] })
  // A company outside the assignment can't be selected.
  assert.deepEqual(scopeFor(row, 'c2'), { kind: 'all', companyIds: ['c3', 'c1'] })
  assert.deepEqual(scopeFor(row, 'c3'), { kind: 'single', companyId: 'c3' })
})

test('scope: VIEWER of several companies gets "all" of exactly those; of one, single', () => {
  const two: ContextUserRow = { id: 'v', role: 'USER', memberships: [], companyAccesses: [{ companyId: 'c1', role: 'VIEWER' }, { companyId: 'x1', role: 'VIEWER' }] }
  assert.deepEqual(scopeFor(two, null), { kind: 'all', companyIds: ['x1', 'c1'] })
  const one: ContextUserRow = { id: 'v', role: 'USER', memberships: [], companyAccesses: [{ companyId: 'c1', role: 'VIEWER' }] }
  assert.deepEqual(scopeFor(one, '__all__'), { kind: 'single', companyId: 'c1' })
})

test('scope: platform admin "ver como" is always a single company', () => {
  const staff: ContextUserRow = { id: 's', role: 'ADMIN', memberships: [m('OWNER')], companyAccesses: [] }
  assert.deepEqual(scopeFor(staff, '__all__', 'x1', other), { kind: 'single', companyId: 'x1' })
  // Without the admin view, the staff member's own org behaves like any owner.
  assert.deepEqual(scopeFor(staff, '__all__'), { kind: 'all', companyIds: ['c2', 'c3', 'c1'] })
})

test('scope: nobody → null', () => {
  const none: ContextUserRow = { id: 'n', role: 'USER', memberships: [], companyAccesses: [] }
  assert.equal(scopeFor(none, '__all__'), null)
})
