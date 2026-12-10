// Run with: npm test (ts-node + Node's built-in test runner).
//
// Every Prisma model with a companyId column must be classified for the tenant
// guard: a new company-scoped model that is not added to DIRECT_TENANT_MODELS
// fails here (and CI).

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { CHILD_TENANT_MODELS, DIRECT_TENANT_MODELS } from '../tenant-guard'

// Reviewed exceptions: access-control tables, read by the authorization layer
// itself (by user id / membership), not company data.
const NOT_TENANT_DATA: Record<string, string> = {
  User: 'login identity; read by id/email by the auth layer',
  MemberCompany: 'membership → company assignment (authorization data)',
  CompanyAccess: 'per-user company access (authorization data)',
}

function modelsWithCompanyId(schema: string): string[] {
  const out: string[] = []
  let model: string | null = null
  for (const line of schema.split('\n')) {
    const start = line.match(/^model (\w+) \{/)
    if (start) model = start[1]
    else if (line.startsWith('}')) model = null
    else if (model && /^\s+companyId\s/.test(line)) out.push(model)
  }
  return out
}

test('every model with companyId is a tenant model (or a reviewed exception)', () => {
  const schema = readFileSync(join(__dirname, '..', '..', '..', '..', 'prisma', 'schema.prisma'), 'utf8')
  const models = modelsWithCompanyId(schema)
  assert.ok(models.includes('QuoteLine'))
  for (const model of models) {
    assert.ok(
      DIRECT_TENANT_MODELS.has(model) || model in CHILD_TENANT_MODELS || model in NOT_TENANT_DATA,
      `${model} has companyId but is not in DIRECT_TENANT_MODELS`
    )
  }
})

test('QuoteLine multi-row queries need a tenant filter', async () => {
  const { checkTenantQuery } = await import('../tenant-guard')
  const q = (args: unknown) => checkTenantQuery({ model: 'QuoteLine', operation: 'findMany', args, unscoped: false })
  assert.equal(q({ where: { opportunityId: 'o1' } }).ok, false)
  assert.equal(q({ where: { companyId: 'c1', opportunityId: 'o1' } }).ok, true)
})
