// Run with: npm test (ts-node + Node's built-in test runner).

import assert from 'node:assert/strict'
import test from 'node:test'
import { opportunityPedido, type PedidoFields } from '../opportunity-labels'

function fields(overrides: Partial<PedidoFields>): PedidoFields {
  return {
    title: 'Compra Directa 1/2026 - Objeto',
    organismo: null,
    description: null,
    objectDescription: null,
    ...overrides,
  }
}

test('strips a leading procedure-type + number prefix', () => {
  const p = opportunityPedido(
    fields({ objectDescription: 'Compra Directa 152/2026 - Reparación de techos' })
  )
  assert.equal(p.text, 'Reparación de techos')
  assert.equal(p.kind, 'text')
})

test('strips "Licitación Abreviada N° 12/2026:" prefix (unaccented, uppercase)', () => {
  const p = opportunityPedido(
    fields({ objectDescription: 'LICITACION ABREVIADA N° 12/2026: SERVICIO DE LIMPIEZA' })
  )
  // Prefix removed, and mostly-uppercase remainder lowered to sentence case.
  assert.equal(p.text, 'Servicio de limpieza')
})

test('strips a leading organismo name', () => {
  const p = opportunityPedido(
    fields({
      organismo: 'Ministerio del Interior',
      objectDescription: 'Ministerio del Interior - Adquisición de chalecos',
    })
  )
  assert.equal(p.text, 'Adquisición de chalecos')
})

test('mostly-uppercase text becomes sentence case', () => {
  const p = opportunityPedido(fields({ objectDescription: 'ADQUISICIÓN DE COMPUTADORAS' }))
  assert.equal(p.text, 'Adquisición de computadoras')
})

test('truncates to ~120 chars with an ellipsis, keeping full intact', () => {
  const long = `Servicio integral ${'muy largo '.repeat(30)}`.trim()
  const p = opportunityPedido(fields({ objectDescription: long }))
  assert.ok(p.text.length <= 120)
  assert.ok(p.text.endsWith('…'))
  assert.equal(p.full.length > p.text.length, true)
})

test('generic text + items → lists the items', () => {
  const p = opportunityPedido(
    fields({
      title: 'ADQUISICIÓN ARTÍCULOS DE ALMACENES - PAPELERIA',
      description: 'Según detalle',
    }),
    ['ETIQUETA AUTOADHESIVA', 'MARCADOR', 'RESMA A4', 'CINTA', 'TÓNER']
  )
  assert.equal(p.kind, 'items')
  assert.ok(p.text.startsWith('Ítems: '))
  assert.ok(p.text.includes('(+1 más)')) // 5 names, 4 shown
})

test('generic text without items → falls back to cleaned text', () => {
  const p = opportunityPedido(
    fields({ title: 'ADQUISICIÓN ARTÍCULOS DE ALMACENES - PAPELERIA', description: 'Según detalle' })
  )
  assert.equal(p.kind, 'text')
})

test('does not duplicate the organismo when it is not a prefix', () => {
  const p = opportunityPedido(
    fields({ organismo: 'Intendencia de Salto', objectDescription: 'Compra de uniformes' })
  )
  // The organismo is shown in its own column, not inside the pedido.
  assert.equal(p.text, 'Compra de uniformes')
  assert.ok(!p.text.includes('Intendencia'))
})
