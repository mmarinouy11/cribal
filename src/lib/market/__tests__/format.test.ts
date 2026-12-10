// Run with: npm test (ts-node + Node's built-in test runner).

import assert from 'node:assert/strict'
import test from 'node:test'
import { characteristicsText, formatPrice, itemSummaryLine, referenceLine } from '../format'

test('prices: two decimals, currency always shown', () => {
  assert.equal(formatPrice(9500, 'UYU'), '$ 9.500,00')
  assert.equal(formatPrice(1250, 'USD'), 'U$S 1.250,00')
  assert.equal(formatPrice(18.5, 'UYU'), '$ 18,50')
  assert.equal(formatPrice(10, 'EUR'), '€ 10,00')
  assert.equal(formatPrice(3, 'XYZ'), 'XYZ 3,00')
})

test('reference line, sin IVA, with date and n', () => {
  const line = referenceLine({
    unit: 'UNIDAD',
    currency: 'UYU',
    n: 4,
    median: 10300,
    min: 9800,
    max: 12000,
    last: { date: '2026-11-18T00:00:00.000Z', price: 10300 },
  })
  assert.equal(
    line,
    'Referencia sin IVA: mediana $ 10.300,00 · última $ 10.300,00 (18/11/2026) · rango $ 9.800,00 – $ 12.000,00 · 4 precios'
  )
  assert.ok(
    referenceLine({ unit: 'KG', currency: 'UYU', n: 1, median: 18.5, min: 18.5, max: 18.5, last: { date: null, price: 18.5 } }).startsWith(
      'Referencia sin IVA por KG: mediana $ 18,50'
    )
  )
})

test('Detalle item line: quantity × name · key characteristics (· currency when not pesos)', () => {
  assert.equal(
    itemSummaryLine({
      itemNumber: 1,
      name: 'EQUIPO DE AIRE ACONDICIONADO SPLIT',
      articleCode: '17384',
      quantity: '7,00 UNIDAD',
      unit: 'UNIDAD',
      characteristics: { Potencia: '18000 BTU / H' },
      currency: 'UYU',
    }),
    '7 × Equipo de aire acondicionado split · Potencia 18.000 BTU/h'
  )
  assert.equal(
    itemSummaryLine({ itemNumber: 2, name: 'CEMENTO PORTLAND', articleCode: '1', quantity: '500,00 KG', unit: 'KG', characteristics: { Presentación: 'BOLSA' }, currency: 'USD' }),
    '500 KG × Cemento portland · Presentación: bolsa · USD'
  )
  // Old shape, no quantity.
  assert.equal(itemSummaryLine({ itemNumber: 3, name: 'SERVICIO', articleCode: null, quantity: null, unit: null }), 'Servicio')
})

test('characteristics text under the item name', () => {
  assert.equal(characteristicsText({ Potencia: '18000 BTU / H' }), 'Potencia: 18000 BTU / H')
  assert.equal(characteristicsText({ Potencia: '18000 BTU / H', Tipo: 'SPLIT' }), 'Potencia: 18000 BTU / H · Tipo: SPLIT')
  assert.equal(characteristicsText({}), '')
  assert.equal(characteristicsText(undefined), '')
})
