// Run with: npm test (ts-node + Node's built-in test runner).

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { adjudicationState, parseAdjudicationDetail } from '../../scraper/arce-parser'
import {
  automaticOutcome,
  awardLineRows,
  companyBid,
  itemResults,
  matchSupplier,
  normalizeCompanyName,
  priceGapPct,
} from '../award'
import { awardStatusOf } from '../selection'
import { resolutionUrlOf } from '../results'

const fixture = (id: string) =>
  readFileSync(join(__dirname, '..', '..', 'scraper', '__tests__', 'fixtures', `award-${id}.html`), 'utf8')

const html1383180 = fixture('1383180')
const html1393634 = fixture('1393634')
const rows1383180 = awardLineRows(parseAdjudicationDetail(html1383180), null)
const rows1393634 = awardLineRows(parseAdjudicationDetail(html1393634), null)

test('1383180: partial adjudication stored per item and supplier', () => {
  assert.equal(awardStatusOf(adjudicationState(html1383180)), 'ADJUDICADA_PARCIAL')
  assert.deepEqual(
    rows1383180.map((r) => [r.itemNumber, r.supplierName, r.supplierRut, r.unitPriceNoTax, r.currency, r.quantity]),
    [
      [5, 'BICLIMA S.A.', '216543210018', 9500, 'UYU', '2'],
      [6, 'BICLIMA S.A.', '216543210018', 10300, 'UYU', '3'],
    ]
  )
  assert.equal(rows1383180[0].awardedAt?.toISOString(), '2026-11-18T00:00:00.000Z')
})

test('1393634: every item to one supplier; a "totalmente" page is ADJUDICADA_TOTAL', () => {
  assert.deepEqual(rows1393634.map((r) => r.itemNumber), [1, 2, 3, 4])
  assert.ok(rows1393634.every((r) => r.supplierName === 'FRIO SUR SRL' && r.supplierRut === '211111110011'))
  const total = html1393634.replace(/Adjudicada parcialmente/g, 'Adjudicada totalmente')
  assert.equal(awardStatusOf(adjudicationState(total)), 'ADJUDICADA_TOTAL')
})

test('several lines of the same supplier and item keep one row (the natural key)', () => {
  const detail = parseAdjudicationDetail(html1383180)
  const doubled = { ...detail, lines: [...detail.lines, { ...detail.lines[0], variation: 'otra talla', unitPriceNoTax: 1 }] }
  const rows = awardLineRows(doubled, null)
  assert.equal(rows.length, 2)
  assert.equal(rows[0].unitPriceNoTax, 9500)
})

test('won by RUT; lost when awarded to someone else; quote items without award are NO_ADJUDICADO', () => {
  const biclima = { rut: '21.654.321-0018', legalName: 'Biclima Sociedad Anónima' }
  const results = itemResults(rows1383180, biclima, [
    { itemNumber: 5, unitPrice: 9000, currency: 'UYU' },
    { itemNumber: 7, unitPrice: 5000, currency: 'UYU' },
  ], new Set([5, 7]))
  assert.deepEqual(
    results.map((r) => [r.itemNumber, r.result, r.diffPct]),
    [
      [5, 'GANADO', -5.3],
      [6, 'GANADO', null],
      [7, 'NO_ADJUDICADO', null],
    ]
  )
  const other = itemResults(rows1383180, { rut: '217777770011', legalName: 'Electroaire SRL' }, [
    { itemNumber: 5, unitPrice: 9975, currency: 'UYU' },
    { itemNumber: 6, unitPrice: 9000, currency: 'USD' },
  ], new Set([5, 6]))
  assert.deepEqual(
    other.map((r) => [r.itemNumber, r.result, r.winners[0].name, r.diffPct]),
    [
      [5, 'PERDIDO', 'BICLIMA S.A.', 5],
      [6, 'PERDIDO', 'BICLIMA S.A.', null], // different currency: no comparison
    ]
  )
})

const ALL_1393634 = new Set([1, 2, 3, 4])

test('without RUT on the page: same razón social wins, a similar one stays unconfirmed', () => {
  const noRut = rows1393634.map((r) => ({ ...r, supplierRut: null }))
  assert.equal(itemResults(noRut, { rut: '211111110011', legalName: 'Frío Sur S.R.L.' }, [], ALL_1393634)[0].result, 'GANADO')
  assert.equal(itemResults(noRut, { rut: null, legalName: 'FRIO SUR SOCIEDAD DE RESPONSABILIDAD LIMITADA' }, [], ALL_1393634)[0].result, 'GANADO')
  assert.equal(itemResults(noRut, { rut: null, legalName: 'Frío Sur Instalaciones SRL' }, [], ALL_1393634)[0].result, 'SIN_CONFIRMAR')
  assert.equal(itemResults(noRut, { rut: null, legalName: 'Biclima SA' }, [], ALL_1393634)[0].result, 'PERDIDO')
  assert.equal(itemResults(noRut, { rut: null, legalName: null }, [], ALL_1393634)[0].result, 'PERDIDO')
})

test('razón social normalization', () => {
  assert.equal(normalizeCompanyName('BICLIMA S.A.'), 'BICLIMA')
  assert.equal(normalizeCompanyName('BARBADOS S A'), 'BARBADOS')
  assert.equal(normalizeCompanyName('Bidalcor Sociedad Anónima'), 'BIDALCOR')
  assert.equal(normalizeCompanyName('Frío Sur S.R.L.'), 'FRIO SUR')
  assert.equal(matchSupplier({ name: 'BICLIMA SRL', rut: '216526000014' }, { rut: '216526000015', legalName: 'BICLIMA SRL' }), 'other')
})

test('price gap: same currency, both prices', () => {
  assert.equal(priceGapPct({ price: 110, currency: 'UYU' }, { price: 100, currency: 'UYU' }), 10)
  assert.equal(priceGapPct({ price: 110, currency: 'USD' }, { price: 100, currency: 'UYU' }), null)
  assert.equal(priceGapPct({ price: null, currency: 'UYU' }, { price: 100, currency: 'UYU' }), null)
})

const won = itemResults(rows1393634, { rut: '211111110011', legalName: null }, [], ALL_1393634)
const lost = itemResults(rows1393634, { rut: '219999990011', legalName: null }, [], ALL_1393634)

test('automatic outcome only for a company that bid, never over a manual one', () => {
  const base = { awardStatus: 'ADJUDICADA_TOTAL' as const, bid: true, status: 'OFERTADA' as const, outcomeSource: null }
  assert.equal(automaticOutcome({ ...base, results: won }), 'GANADA')
  assert.equal(automaticOutcome({ ...base, results: lost }), 'PERDIDA')
  assert.equal(automaticOutcome({ ...base, results: won, bid: false }), null)
  assert.equal(automaticOutcome({ ...base, results: won, outcomeSource: 'MANUAL' }), null)
  assert.equal(automaticOutcome({ ...base, results: won, status: 'DESESTIMADA' }), null)
  for (const awardStatus of ['DESIERTA', 'SIN_EFECTO', 'ANULADA', 'OFERTAS_RECHAZADAS'] as const) {
    assert.equal(automaticOutcome({ ...base, awardStatus, results: [] }), 'DESIERTA')
  }
  const unconfirmed = itemResults(
    rows1393634.map((r) => ({ ...r, supplierRut: null })),
    { rut: null, legalName: 'Frío Sur Instalaciones' },
    [],
    null
  )
  assert.equal(automaticOutcome({ ...base, results: unconfirmed }), null)
  // Partial: one item won among several → GANADA.
  const mixed = itemResults(
    [...rows1383180, { ...rows1383180[0], itemNumber: 9, supplierName: 'OTRO SA', supplierRut: '210000000011' }],
    { rut: '216543210018', legalName: null },
    [],
    null
  )
  assert.equal(automaticOutcome({ ...base, awardStatus: 'ADJUDICADA_PARCIAL', results: mixed }), 'GANADA')
})

test('who bid: OFERTADA, or the RUT in the opening record', () => {
  const offerers = [{ rut: '216526000014' }]
  assert.equal(companyBid('OFERTADA', null, []), true)
  assert.equal(companyBid('PROCESANDO', '216526000014', offerers), true)
  assert.equal(companyBid('CERRADA', '216526000014', offerers), true)
  assert.equal(companyBid('PROCESANDO', '216526000099', offerers), false)
})

test('resolution link, when the page publishes one', () => {
  assert.equal(resolutionUrlOf('<a href="/Resoluciones/resol_1393634.pdf">Resolución</a>'), 'https://www.comprasestatales.gub.uy/Resoluciones/resol_1393634.pdf')
  assert.equal(resolutionUrlOf(html1383180), null)
})
