// Run with: npm test (ts-node + Node's built-in test runner).

import assert from 'node:assert/strict'
import test from 'node:test'
import {
  opportunityPedido,
  opportunityObjeto,
  opportunityCallLabel,
  type PedidoFields,
} from '../opportunity-labels'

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
  assert.ok(p.text.includes('(+1 más)')) // 5 distinct names, 4 shown
})

test('identical item names are grouped with a ×count (case/accent-insensitive)', () => {
  const p = opportunityPedido(
    fields({ title: 'ADQUISICIÓN ARTÍCULOS - VARIOS', description: 'Según detalle' }),
    ['Equipo de aire acondicionado split', 'EQUIPO DE AIRE ACONDICIONADO SPLIT', 'equipo de aire  acondicionado split']
  )
  assert.equal(p.kind, 'items')
  assert.equal(p.text, 'Ítems: Equipo de aire acondicionado split ×3')
})

test('"(+N más)" counts remaining DISTINCT names, not raw rows', () => {
  const p = opportunityPedido(
    fields({ title: 'ADQUISICIÓN ARTÍCULOS - VARIOS', description: 'Según detalle' }),
    ['A', 'A', 'B', 'C', 'D', 'E'] // 5 distinct, 4 shown → +1 distinct
  )
  assert.ok(p.text.includes('A ×2'))
  assert.ok(p.text.includes('(+1 más)'))
})

test('strips a leading expediente code when enough text remains', () => {
  const p = opportunityPedido(fields({ objectDescription: 'E 679/26- Reparación de techos del anexo' }))
  assert.equal(p.text, 'Reparación de techos del anexo')
})

test('strips a 4-digit-year expediente code', () => {
  const p = opportunityPedido(fields({ objectDescription: 'EXP 12/2026 - Servicio de vigilancia nocturna' }))
  assert.equal(p.text, 'Servicio de vigilancia nocturna')
})

test('keeps the expediente code when stripping would leave too little text', () => {
  const p = opportunityPedido(fields({ objectDescription: 'E 679/26 - Cámaras' }))
  // Remainder "Cámaras" (< 15 chars) would be meaningless, so leave the text intact.
  assert.ok(p.text.includes('679/26'))
})

test('opportunityObjeto lowers mostly-uppercase object to sentence case', () => {
  assert.equal(
    opportunityObjeto({
      title: 'x',
      organismo: null,
      tenderType: null,
      description: null,
      objectDescription: 'ADQUISICIÓN DE COMPUTADORAS DE ESCRITORIO',
    }),
    'Adquisición de computadoras de escritorio'
  )
})

test('opportunityCallLabel falls back to the title when tenderType is null', () => {
  const label = opportunityCallLabel(
    { title: 'Compra Directa 24/2026 | Ministerio X', tenderType: null },
    { shortType: true }
  )
  assert.equal(label, 'Compra 24/2026')
})

test('opportunityCallLabel resolves an unaccented uppercase title type', () => {
  const label = opportunityCallLabel(
    { title: 'LICITACION ABREVIADA 619/2026 | Intendencia', tenderType: 'Otro' },
    { shortType: true }
  )
  // "Otro" is ignored; the type is recovered from the title (accent-insensitive).
  assert.equal(label, 'Licitación 619/2026')
})

test('opportunityCallLabel leaves the number alone when no type is present', () => {
  const label = opportunityCallLabel(
    { title: 'Expediente 619/2026 | Organismo', tenderType: null },
    { shortType: true }
  )
  assert.equal(label, '619/2026')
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
