// Run with: npm test (ts-node + Node's built-in test runner).

import assert from 'node:assert/strict'
import test from 'node:test'
import { propuestaSections } from '../propuesta-sections'

test('open states: checklist and the proposal editor with its assistant', () => {
  for (const status of ['NUEVA', 'PROCESANDO', 'PENDIENTE_RESPUESTA', 'OFERTADA', 'DESESTIMADA'] as const) {
    assert.deepEqual(propuestaSections(status, null), { checklist: true, proposal: 'editor', quote: true })
  }
})

test('CERRADA (with or without a result, e.g. 1387662 added by hand): no checklist, no editor; Mi cotización stays', () => {
  assert.deepEqual(propuestaSections('CERRADA', null), { checklist: false, proposal: 'none', quote: true })
  assert.deepEqual(propuestaSections('CERRADA', '   '), { checklist: false, proposal: 'none', quote: true })
  // A proposal saved before the call closed: read-only, folded.
  assert.deepEqual(propuestaSections('CERRADA', 'Montevideo, 1 de diciembre…'), { checklist: false, proposal: 'saved', quote: true })
})
