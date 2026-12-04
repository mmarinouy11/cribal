// Run with: npm test (ts-node + Node's built-in test runner).

import assert from 'node:assert/strict'
import test from 'node:test'
import { checkTenantQuery, findVanishingCompanyId, hasTenantFilter } from '../tenant-guard'
import { currentUnscopedReason, runUnscoped } from '../unscoped'

const q = (model: string, operation: string, args: unknown, unscoped = false) =>
  checkTenantQuery({ model, operation, args, unscoped })

// --- rule 1: a vanishing companyId is always rejected --------------------------

test('companyId: undefined is rejected, even inside runUnscoped', () => {
  for (const unscoped of [false, true]) {
    const v = q('Opportunity', 'findMany', { where: { companyId: undefined } }, unscoped)
    assert.equal(v.ok, false)
  }
})

test('companyId: null and { equals: undefined } are rejected', () => {
  assert.equal(q('Niche', 'count', { where: { companyId: null } }).ok, false)
  assert.equal(q('Run', 'findFirst', { where: { companyId: { equals: undefined } } }).ok, false)
})

test('a vanishing companyId deep in AND/OR/relation filters is found', () => {
  assert.equal(findVanishingCompanyId({ AND: [{ id: 'x' }, { companyId: undefined }] }), 'where.AND[1].companyId')
  assert.equal(findVanishingCompanyId({ run: { companyId: undefined } }), 'where.run.companyId')
  assert.equal(findVanishingCompanyId({ companyId: 'a1', status: 'NUEVA' }), null)
})

test('rule 1 also guards single-row operations (findUnique / update / upsert)', () => {
  assert.equal(q('CompanyProfile', 'findUnique', { where: { companyId: undefined } }).ok, false)
  assert.equal(q('Opportunity', 'update', { where: { id: 'o1', companyId: undefined }, data: {} }).ok, false)
})

// --- rule 2: multi-row operations need a tenant filter -------------------------

test('multi-row reads/writes on tenant models without a filter are rejected', () => {
  for (const operation of ['findMany', 'findFirst', 'count', 'aggregate', 'groupBy', 'updateMany', 'deleteMany']) {
    assert.equal(q('Opportunity', operation, {}).ok, false, `${operation} with no args`)
    assert.equal(q('Opportunity', operation, { where: { status: 'NUEVA' } }).ok, false, operation)
  }
})

test('companyId as string, equals or non-empty in passes', () => {
  assert.equal(q('Opportunity', 'findMany', { where: { companyId: 'a1' } }).ok, true)
  assert.equal(q('Opportunity', 'findMany', { where: { companyId: { equals: 'a1' } } }).ok, true)
  assert.equal(q('Opportunity', 'findMany', { where: { companyId: { in: ['a1', 'a2'] } } }).ok, true)
  assert.equal(q('Opportunity', 'findMany', { where: { companyId: { in: [] } } }).ok, false)
})

test('an id / id-in filter pins specific rows and passes', () => {
  assert.equal(q('Opportunity', 'findFirst', { where: { id: 'o1' } }).ok, true)
  assert.equal(q('Opportunity', 'findMany', { where: { id: { in: ['o1', 'o2'] } } }).ok, true)
})

test('AND: one scoped conjunct is enough; OR: every branch must be scoped', () => {
  assert.equal(q('Niche', 'findMany', { where: { AND: [{ status: 'NUEVO' }, { companyId: 'a1' }] } }).ok, true)
  assert.equal(q('Niche', 'findMany', { where: { OR: [{ companyId: 'a1' }, { companyId: 'a2' }] } }).ok, true)
  assert.equal(q('Niche', 'findMany', { where: { OR: [{ companyId: 'a1' }, { status: 'NUEVO' }] } }).ok, false)
})

test('child models pass with their parent key or parent relation filter', () => {
  assert.equal(q('RawPublication', 'count', { where: { runId: 'r1' } }).ok, true)
  assert.equal(q('RawPublication', 'groupBy', { where: { runId: { in: ['r1'] } } }).ok, true)
  assert.equal(q('RawPublication', 'deleteMany', { where: { run: { companyId: 'a1' } } }).ok, true)
  assert.equal(q('ChatMessage', 'deleteMany', { where: { chat: { companyId: 'a1' } } }).ok, true)
  assert.equal(q('ProposalChatMessage', 'findMany', { where: { chatId: 'c1' } }).ok, true)
  assert.equal(q('RawPublication', 'findMany', { where: { filterResult: 'guardado' } }).ok, false)
  assert.equal(hasTenantFilter({ chat: { opportunityId: 'o1' } }, 'ChatMessage'), false)
})

test('single-row unique operations and creates are not rule-2 checked', () => {
  for (const operation of ['findUnique', 'update', 'delete', 'upsert', 'create', 'createMany']) {
    assert.equal(q('Opportunity', operation, { where: { id: 'o1' }, data: {} }).ok, true, operation)
  }
})

test('non-tenant models are never checked', () => {
  for (const model of ['CompanyConfig', 'User', 'GlobalTender', 'FeedCache', 'LandingLead', 'Organization']) {
    assert.equal(q(model, 'findMany', {}).ok, true, model)
  }
})

test('runUnscoped skips rule 2 only', () => {
  assert.equal(q('Run', 'findMany', {}, true).ok, true)
  assert.equal(q('Run', 'findMany', { where: { companyId: undefined } }, true).ok, false)
})

test('runUnscoped propagates through async work and requires a reason', async () => {
  assert.equal(currentUnscopedReason(), undefined)
  const seen = await runUnscoped('test: cross-tenant read', async () => {
    await new Promise((r) => setTimeout(r, 1))
    return currentUnscopedReason()
  })
  assert.equal(seen, 'test: cross-tenant read')
  assert.equal(currentUnscopedReason(), undefined)
  assert.throws(() => runUnscoped('  ', async () => 1))
})

test('runUnscoped covers LAZY thenables (Prisma queries run on .then())', async () => {
  // A Prisma query does nothing until .then() is called. Model it: the work
  // reads the unscoped flag at .then() time, like the guard extension does.
  const lazy: PromiseLike<string | undefined> = {
    then(onfulfilled, onrejected) {
      return Promise.resolve(currentUnscopedReason()).then(onfulfilled, onrejected)
    },
  }
  const seen = await runUnscoped('test: lazy query', () => lazy)
  assert.equal(seen, 'test: lazy query')
})
