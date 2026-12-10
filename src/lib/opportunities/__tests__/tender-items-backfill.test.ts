// Run with: npm test (ts-node + Node's built-in test runner).

import assert from 'node:assert/strict'
import test from 'node:test'
import { parseIdsEnv, planTenderItemsBackfill, type BackfillOpportunity } from '../tender-items-backfill'

// CD 7044/2026 (1389707): Visuar's copy is closed. 1383180 has one open and one closed copy.
const opps: BackfillOpportunity[] = [
  { id: 'visuar-7044', tenderId: '1389707', open: false },
  { id: 'a-1383180', tenderId: '1383180', open: true },
  { id: 'b-1383180', tenderId: '1383180', open: false },
]
const base = { ids: null, all: false, onlyOpen: true, limit: 50 }

test('default: only open opportunities — the closed copy is not updated', () => {
  const plan = planTenderItemsBackfill(opps, ['1389707'], base)
  assert.deepEqual(plan.tenderIds, ['1383180'])
  assert.deepEqual(plan.targets.get('1383180'), ['a-1383180'])
  assert.equal(plan.targets.has('1389707'), false)
})

test('ALL=1: global rows without characteristics are processed and EVERY copy is updated, closed ones too', () => {
  const plan = planTenderItemsBackfill(opps, ['1389707'], { ...base, all: true })
  assert.deepEqual(plan.tenderIds, ['1383180', '1389707'])
  assert.deepEqual(plan.targets.get('1389707'), ['visuar-7044'])
  assert.deepEqual(plan.targets.get('1383180'), ['a-1383180', 'b-1383180'])
})

test('IDS=1389707,1383180: only those tenders, all their opportunities in any state', () => {
  const plan = planTenderItemsBackfill(opps, [], { ...base, ids: ['1389707', '1383180'] })
  assert.deepEqual(plan.tenderIds, ['1389707', '1383180'])
  assert.deepEqual(plan.targets.get('1389707'), ['visuar-7044'])
  assert.deepEqual(plan.targets.get('1383180'), ['a-1383180', 'b-1383180'])
})

test('IDS of a tender without opportunities still refreshes global_tenders (no copies to update)', () => {
  const plan = planTenderItemsBackfill(opps, [], { ...base, ids: ['999'] })
  assert.deepEqual(plan.tenderIds, ['999'])
  assert.deepEqual(plan.targets.get('999'), [])
})

test('LIMIT caps the tenders; ONLY_OPEN=0 selects every state without widening the default targets', () => {
  assert.deepEqual(planTenderItemsBackfill(opps, ['1389707'], { ...base, all: true, limit: 1 }).tenderIds, ['1383180'])
  const all = planTenderItemsBackfill(opps, [], { ...base, onlyOpen: false })
  assert.deepEqual(all.tenderIds, ['1389707', '1383180'])
  assert.deepEqual(all.targets.get('1389707'), ['visuar-7044'])
})

test('IDS env parsing', () => {
  assert.deepEqual(parseIdsEnv('1389707,1383180'), ['1389707', '1383180'])
  assert.deepEqual(parseIdsEnv(' 1389707 , arce|1383180,1389707 '), ['1389707', '1383180'])
  assert.equal(parseIdsEnv(''), null)
  assert.equal(parseIdsEnv(undefined), null)
})
