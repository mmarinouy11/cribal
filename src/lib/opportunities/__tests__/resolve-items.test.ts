// Run with: npm test (ts-node + Node's built-in test runner).

import assert from 'node:assert/strict'
import test from 'node:test'
import type { Prisma } from '@prisma/client'
import { resolveOpportunityItems } from '../resolve-items'

const json = (v: unknown) => v as Prisma.JsonValue
// Visuar's closed copy of CD 7044/2026 (1389707): written before characteristics were parsed.
const own = json([
  { itemNumber: 1, name: 'EQUIPO DE AIRE ACONDICIONADO SPLIT', articleCode: '4472', quantity: '7,00 UNIDAD', unit: 'UNIDAD' },
  { itemNumber: 2, name: 'EQUIPO DE AIRE ACONDICIONADO SPLIT', articleCode: '4472', quantity: '6,00 UNIDAD', unit: 'UNIDAD', characteristics: {} },
  { itemNumber: 3, name: 'EQUIPO DE AIRE ACONDICIONADO SPLIT', articleCode: '4472', quantity: '2,00 UNIDAD', unit: 'UNIDAD' },
])
const shared = json([
  { itemNumber: 1, name: 'EQUIPO DE AIRE ACONDICIONADO SPLIT', articleCode: '4472', quantity: '7,00 UNIDAD', unit: 'UNIDAD', characteristics: { Potencia: '18000 BTU / H' }, currency: 'UYU' },
  { itemNumber: 2, name: 'EQUIPO DE AIRE ACONDICIONADO SPLIT', articleCode: '4472', quantity: '6,00 UNIDAD', unit: 'UNIDAD', characteristics: { Potencia: '24000 BTU / H' }, currency: 'UYU' },
  { itemNumber: 3, name: 'EQUIPO DE AIRE ACONDICIONADO SPLIT', articleCode: '4472', quantity: '2,00 UNIDAD', unit: 'UNIDAD', characteristics: { Potencia: '12000 BTU / H' } },
])

test('an opportunity without characteristics gets them (and the currency) from global_tenders', () => {
  const items = resolveOpportunityItems(own, shared)
  assert.deepEqual(
    items.map((i) => [i.itemNumber, i.characteristics?.Potencia, i.currency ?? null, i.quantity]),
    [
      [1, '18000 BTU / H', 'UYU', '7,00 UNIDAD'],
      [2, '24000 BTU / H', 'UYU', '6,00 UNIDAD'],
      [3, '12000 BTU / H', null, '2,00 UNIDAD'],
    ]
  )
})

test('same itemNumber but a different articleCode → that item is not completed', () => {
  const other = json([{ itemNumber: 1, name: 'INSTALACION', articleCode: '8441', quantity: null, unit: null, characteristics: { Potencia: '18000 BTU / H' }, currency: 'USD' }])
  const [first] = resolveOpportunityItems(own, other)
  assert.equal(first.characteristics, undefined)
  assert.equal(first.currency, undefined)
})

test('the opportunity\'s own characteristics are kept; no shared row → unchanged; no own items → shared ones', () => {
  const withOwn = json([{ itemNumber: 1, name: 'X', articleCode: '4472', quantity: null, unit: null, characteristics: { Potencia: '9000 BTU / H' }, currency: 'USD' }])
  const [kept] = resolveOpportunityItems(withOwn, shared)
  assert.deepEqual(kept.characteristics, { Potencia: '9000 BTU / H' })
  assert.equal(kept.currency, 'USD')
  assert.deepEqual(resolveOpportunityItems(own, null), resolveOpportunityItems(own, json([])))
  assert.equal(resolveOpportunityItems(own, null)[0].characteristics, undefined)
  assert.equal(resolveOpportunityItems(null, shared).length, 3)
  assert.deepEqual(resolveOpportunityItems(null, null), [])
})
