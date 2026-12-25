// Run with: npm test (ts-node + Node's built-in test runner).

import assert from 'node:assert/strict'
import test from 'node:test'
import { lacksItems, planMissingItems, type MissingItemsRow } from '../missing-items'

const ITEMS_1387662 = [
  { itemNumber: 1, name: 'SOFTWARE DE SISTEMA OPERATIVO', articleCode: '2182' },
  { itemNumber: 2, name: 'LICENCIA DE SOFTWARE', articleCode: '74875' },
  { itemNumber: 3, name: 'LICENCIA DE SOFTWARE', articleCode: '74875' },
]

const row = (id: string, tenderId: string, tenderItems: MissingItemsRow['tenderItems'] = null): MissingItemsRow => ({
  id,
  companyId: 'c1',
  tenderId,
  tenderItems,
})

test('an opportunity lacks items only when neither its copy nor the shared row has any', () => {
  assert.equal(lacksItems(null, null), true)
  assert.equal(lacksItems([], []), true)
  assert.equal(lacksItems(null, ITEMS_1387662), false)
  assert.equal(lacksItems(ITEMS_1387662, null), false)
})

test('1387662 added by hand while closed (no items anywhere) is planned; one with items is not', () => {
  const rows = [row('tenarai', '1387662'), row('other', '1387662', []), row('ok', '1300000', ITEMS_1387662)]
  const plan = planMissingItems(rows, new Map([['1387662', null]]), 10)
  assert.deepEqual([...plan.keys()], ['1387662'])
  assert.deepEqual(plan.get('1387662')?.map((r) => r.id), ['tenarai', 'other'])
})

test('items in the shared row already show (resolved at read time): nothing to do', () => {
  const plan = planMissingItems([row('a', '1387662')], new Map([['1387662', ITEMS_1387662]]), 10)
  assert.equal(plan.size, 0)
})

test('non-ARCE ids are skipped; the limit counts tenders, not opportunities', () => {
  const rows = [row('x', 'manual-abc'), row('a', '1'), row('b', '1'), row('c', '2'), row('d', '3')]
  const plan = planMissingItems(rows, new Map(), 2)
  assert.deepEqual([...plan.keys()], ['1', '2'])
  assert.deepEqual(plan.get('1')?.map((r) => r.id), ['a', 'b'])
})
