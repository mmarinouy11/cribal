// Run with: npm test (ts-node + Node's built-in test runner).

import assert from 'node:assert/strict'
import test from 'node:test'
import { TABS } from '../detail-tabs'

test('ficha tabs: Detalle · Consultar pliego · Mercado · Propuesta, same URL keys', () => {
  assert.deepEqual(
    TABS.map((t) => t.label),
    ['Detalle', 'Consultar pliego', 'Mercado', 'Propuesta']
  )
  assert.deepEqual(
    TABS.map((t) => t.key),
    ['detalle', 'chat', 'mercado', 'propuesta']
  )
})
