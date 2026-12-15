// Run with: npm test (ts-node + Node's built-in test runner).
//
// Every Prisma model with a companyId column must be classified for the tenant
// guard: a new company-scoped model that is not added to DIRECT_TENANT_MODELS
// fails here (and CI).

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { CHILD_TENANT_MODELS, DIRECT_TENANT_MODELS, GLOBAL_MODELS, checkTenantQuery } from '../tenant-guard'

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
  assert.ok(models.includes('RequirementCheck'))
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

test('RequirementCheck is a direct tenant model: multi-row queries need a tenant filter', async () => {
  const { checkTenantQuery } = await import('../tenant-guard')
  assert.ok(DIRECT_TENANT_MODELS.has('RequirementCheck'))
  const q = (args: unknown) => checkTenantQuery({ model: 'RequirementCheck', operation: 'findMany', args, unscoped: false })
  assert.equal(q({ where: { opportunityId: 'o1' } }).ok, false)
  assert.equal(q({ where: { companyId: 'c1', opportunityId: 'o1' } }).ok, true)
})

test('MKT3b: offer reports and their lines are company data (never global), every multi-row query filtered', () => {
  const schema = readFileSync(join(__dirname, '..', '..', '..', '..', 'prisma', 'schema.prisma'), 'utf8')
  const models = modelsWithCompanyId(schema)
  for (const model of ['OfferReport', 'OfferReportLine']) {
    assert.ok(models.includes(model), `${model} has no companyId`)
    assert.ok(DIRECT_TENANT_MODELS.has(model), `${model} is not a direct tenant model`)
    assert.ok(!GLOBAL_MODELS.has(model), `${model} must not be global`)
    for (const operation of ['findMany', 'findFirst', 'count', 'deleteMany', 'updateMany', 'aggregate']) {
      const q = (args: unknown) => checkTenantQuery({ model, operation, args, unscoped: false })
      assert.equal(q({ where: { opportunityId: 'o1' } }).ok, false, `${model}.${operation} without companyId`)
      assert.equal(q({ where: { reportId: 'r1' } }).ok, false, `${model}.${operation} by report only`)
      assert.equal(q({ where: { companyId: 'c1', reportId: 'r1' } }).ok, true, `${model}.${operation} scoped`)
    }
    // companyId: undefined never reaches the database, even unscoped.
    assert.equal(checkTenantQuery({ model, operation: 'findMany', args: { where: { companyId: undefined } }, unscoped: true }).ok, false)
  }
})

test('global models carry no companyId and are never tenant models (TenderConditions included)', () => {
  const schema = readFileSync(join(__dirname, '..', '..', '..', '..', 'prisma', 'schema.prisma'), 'utf8')
  const withCompany = new Set(modelsWithCompanyId(schema))
  const models = new Set([...schema.matchAll(/^model (\w+) \{/gm)].map((m) => m[1]))
  assert.ok(GLOBAL_MODELS.has('TenderConditions'))
  for (const model of GLOBAL_MODELS) {
    assert.ok(models.has(model), `${model} is not in the schema`)
    assert.ok(!withCompany.has(model), `${model} is global but has companyId`)
    assert.ok(!DIRECT_TENANT_MODELS.has(model) && !(model in CHILD_TENANT_MODELS), `${model} is classified twice`)
  }
  // Global: a multi-row read needs no tenant filter.
  assert.equal(
    checkTenantQuery({ model: 'TenderConditions', operation: 'findMany', args: { where: { status: 'PENDING' } }, unscoped: false }).ok,
    true
  )
})

test('MKT3a: offerers and award lines are global (public ARCE data, no companyId)', () => {
  assert.ok(GLOBAL_MODELS.has('TenderOfferer'))
  assert.ok(GLOBAL_MODELS.has('TenderAwardLine'))
  assert.equal(
    checkTenantQuery({ model: 'TenderOfferer', operation: 'findMany', args: { where: { rut: '216526000014' } }, unscoped: false }).ok,
    true
  )
})
