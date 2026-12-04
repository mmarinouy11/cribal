// Run with: npm test (ts-node + Node's built-in test runner).

import assert from 'node:assert/strict'
import test from 'node:test'
import { auditTenantRows } from '../tenant-fk-audit'

const companies = new Set(['a1', 'b1'])

test('clean rows: no orphans, no mismatches', () => {
  const audit = auditTenantRows(
    [
      { id: 'p1', companyId: 'a1', opportunityCompanyId: 'a1' },
      { id: 'p2', companyId: 'b1', opportunityCompanyId: 'b1' },
    ],
    companies
  )
  assert.deepEqual(audit, { total: 2, orphanCompanyIds: [], mismatchedIds: [] })
})

test('a companyId without company is an orphan (and also a mismatch)', () => {
  const audit = auditTenantRows([{ id: 'p1', companyId: 'gone', opportunityCompanyId: 'a1' }], companies)
  assert.deepEqual(audit.orphanCompanyIds, ['p1'])
  assert.deepEqual(audit.mismatchedIds, ['p1'])
})

test('a companyId of another existing company is a mismatch, not an orphan', () => {
  const audit = auditTenantRows([{ id: 'p1', companyId: 'b1', opportunityCompanyId: 'a1' }], companies)
  assert.deepEqual(audit.orphanCompanyIds, [])
  assert.deepEqual(audit.mismatchedIds, ['p1'])
})
