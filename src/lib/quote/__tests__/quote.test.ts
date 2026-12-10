// Run with: npm test (ts-node + Node's built-in test runner).

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import type { MarketLine } from '@/lib/market/award-matching'
import type { ItemMarket } from '@/lib/market/analysis-doc'
import type { TenderItem } from '@/lib/scraper/arce-parser'
import {
  formatPct,
  itemQuantity,
  parseUyAmount,
  quoteReferenceOf,
  quoteTotals,
  quoteVsReference,
  type QuoteReference,
} from '../quote'

const fixture = (name: string): MarketLine[] =>
  JSON.parse(readFileSync(join(__dirname, '..', '..', 'market', '__tests__', 'fixtures', name), 'utf8'))

const item18: TenderItem = {
  itemNumber: 1,
  name: 'EQUIPO DE AIRE ACONDICIONADO SPLIT',
  articleCode: '4472',
  quantity: '7,00 UNIDAD',
  unit: 'UNIDAD',
  characteristics: { Potencia: '18000 BTU / H' },
}
const item12: TenderItem = { ...item18, itemNumber: 3, quantity: '2,00 UNIDAD', characteristics: { Potencia: '12000 BTU / H' } }
const market = (item: TenderItem, exact: MarketLine[]): ItemMarket => ({
  item,
  exact,
  sameArticle: [],
  excluded: [],
  reference: null,
  sameArticleReference: null,
})
const ref18 = quoteReferenceOf(market(item18, fixture('7044-18000-btu.json')))
const ref12 = quoteReferenceOf(market(item12, fixture('7044-12000-btu.json')))

test('parseUyAmount: Uruguayan and plain formats', () => {
  for (const text of ['19.605,90', '19605,9', '19605.90', '19605,90', '$ 19.605,90', ' 19605.9 ']) {
    assert.equal(parseUyAmount(text), 19605.9, text)
  }
  assert.equal(parseUyAmount('19.605'), 19605)
  assert.equal(parseUyAmount('1.234.567,5'), 1234567.5)
  assert.equal(parseUyAmount('12'), 12)
  for (const bad of ['', 'abc', '-5', '−5', '0', '0,00', '12,3,4', '19.60.5', '1,23456']) {
    assert.equal(parseUyAmount(bad), null, bad)
  }
})

test('the reference of the 7044 items: median and usual range (P25–P75), min–max with few prices', () => {
  assert.ok(ref18)
  assert.equal(ref18.median, 19605.9)
  assert.equal(ref18.low.toFixed(2), '18263.00')
  assert.equal(ref18.high.toFixed(2), '21100.40')
  assert.equal(ref18.usualRange, true)
  assert.ok(ref12)
  // 3 prices without the outlier: 10.300 / 13.114,75 / 13.434,43 → still a band.
  assert.equal(ref12.median, 13114.75)
  const two: QuoteReference | null = quoteReferenceOf(market(item18, fixture('7044-18000-btu.json').slice(0, 2)))
  assert.deepEqual([two?.low, two?.high, two?.usualRange], [17614.75, 21303.27, false])
  assert.equal(quoteReferenceOf(market(item18, [])), null)
  assert.equal(quoteReferenceOf(null), null)
})

test('quoteVsReference: % vs median and position against the usual range', () => {
  const at = (price: number) => quoteVsReference(price, 'UYU', ref18)
  assert.equal(at(19000).position, 'within')
  assert.equal(formatPct(at(19000).pctVsMedian ?? 0), '−3,1 %')
  assert.equal(at(18000).position, 'below')
  assert.equal(at(21500).position, 'above')
  assert.equal(formatPct(at(21500).pctVsMedian ?? 0), '+9,7 %')
  assert.deepEqual(quoteVsReference(500, 'USD', ref18), { comparable: false, reason: 'currency', pctVsMedian: null, position: null })
  assert.equal(quoteVsReference(19000, 'UYU', null).reason, 'no-reference')
  assert.equal(quoteVsReference(null, 'UYU', ref18).reason, 'no-price')
})

test('quoteTotals: per currency subtotal / IVA / total, vs total at median, items quoted', () => {
  const item5: TenderItem = { ...item18, itemNumber: 5, name: 'INSTALACIÓN', quantity: '1,00 UNIDAD' }
  const totals = quoteTotals(
    [
      { itemNumber: 1, unitPrice: 19000, currency: 'UYU', ivaRate: 22 },
      { itemNumber: 3, unitPrice: 12500, currency: 'UYU', ivaRate: 10 },
      { itemNumber: 5, unitPrice: 300, currency: 'USD', ivaRate: 0 },
      { itemNumber: 9, unitPrice: 999, currency: 'UYU', ivaRate: 22 }, // not an item of the call
    ],
    [item18, item12, item5, { ...item18, itemNumber: 7 }],
    new Map([
      [1, ref18],
      [3, ref12],
      [5, null],
    ])
  )
  assert.equal(totals.quoted, 3)
  assert.equal(totals.items, 4)
  // UYU: 7 × 19.000 + 2 × 12.500 = 158.000; IVA 29.260 + 2.500 = 31.760.
  assert.deepEqual(totals.byCurrency, [
    { currency: 'UYU', subtotal: 158000, iva: 31760, total: 189760 },
    { currency: 'USD', subtotal: 300, iva: 0, total: 300 },
  ])
  // At median: 7 × 19.605,90 + 2 × 13.114,75 = 163.470,80.
  assert.equal(totals.vsMedian?.atMedian, 163470.8)
  assert.equal(totals.vsMedian?.itemsCompared, 2)
  assert.equal(formatPct(totals.vsMedian?.pct ?? 0), '−3,3 %')
})

test('quoteTotals without prices or comparable references', () => {
  const totals = quoteTotals([{ itemNumber: 1, unitPrice: null, currency: 'UYU', ivaRate: 22 }], [item18])
  assert.deepEqual(totals, {
    quoted: 0,
    items: 1,
    itemsWithQuantity: 1,
    quotedWithoutQuantity: 0,
    byCurrency: [],
    vsMedian: null,
    avgVsMedian: null,
  })
})

test('the quantity comes from the tender item', () => {
  assert.equal(itemQuantity({ quantity: '7,00 UNIDAD' }), 7)
  assert.equal(itemQuantity({ quantity: '1.200,50 KG' }), 1200.5)
  assert.equal(itemQuantity({ quantity: null }), null)
})
