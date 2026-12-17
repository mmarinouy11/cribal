// Run with: npm test (ts-node + Node's built-in test runner).

import assert from 'node:assert/strict'
import test from 'node:test'
import { buyerFromGlobal, buyerFromRaw } from '../buyer'

test('buyerFromGlobal: the detail heading wins (Convenio Marco without "| organismo" in the feed)', () => {
  const detailHtml = '<h2>Convenio Marco 8&sol;2026&nbsp;<span class="small">UACM - ARCE</span></h2>'
  assert.equal(buyerFromGlobal({ title: 'Adquisición de Artículos Deportivos', detailHtml }), 'UACM - ARCE')
})

test('buyerFromGlobal: else the last "|" part of the feed title; else nothing', () => {
  assert.equal(
    buyerFromGlobal({ title: 'Compra Directa 12/2026 - Objeto | Intendencia de Paysandú', detailHtml: null }),
    'Intendencia de Paysandú'
  )
  assert.equal(buyerFromGlobal({ title: 'Adquisición de Electrodomésticos', detailHtml: null }), null)
  assert.equal(buyerFromGlobal({ title: null, detailHtml: '<h2>Error</h2>' }), null)
})

test('buyerFromRaw: the normalized tender organismo, when present', () => {
  assert.equal(buyerFromRaw({ organismo: ' ASSE ' }), 'ASSE')
  assert.equal(buyerFromRaw({ organismo: '' }), null)
  assert.equal(buyerFromRaw(null), null)
  assert.equal(buyerFromRaw(['x']), null)
})
