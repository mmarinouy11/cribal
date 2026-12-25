// Run with: npm test (ts-node + Node's built-in test runner).

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { parseOfferReport } from '../parse'
import { uploadProblem } from '../upload'
import {
  currencyCode,
  excludedAtypicalText,
  isAtypicalPrice,
  itemOfferStats,
  ivaRateOf,
  median,
  offerStatsText,
  ownReportPrices,
  quoteFillPlan,
  reportCountsText,
  summarizeItems,
  type OfferLine,
} from '../view'

const report = parseOfferReport(readFileSync(join(__dirname, 'fixtures', 'reporte-ofertas-sice-real.xlsx')))

/** The report's offers as stored, with `own` marked. */
function lines(own: string | null): OfferLine[] {
  return report.items.flatMap((i) =>
    i.offers.map((o) => ({
      itemNumber: i.itemNumber,
      articleCode: i.articleCode,
      itemTitle: i.title,
      supplierName: o.supplierName,
      variation: o.variation,
      unitPriceNoTax: o.unitPriceNoTax,
      currency: o.currency,
      quantity: o.quantity,
      tax: o.tax,
      totalWithTax: o.totalWithTax,
      observation: o.observation,
      preference: o.preference,
      rankInItem: o.rankInItem,
      isOwn: o.supplierName === own,
    }))
  )
}

test('TENARAI in item 2: 7.º de 9, the cheapest (A T S.A.S $ 1.399), the median and both gaps', () => {
  const [one, two, three] = summarizeItems(lines('TENARAI TECHNOLOGIES S.A.'))
  assert.equal(two.itemNumber, 2)
  assert.equal(two.ownPosition, '7.º de 9')
  assert.equal(two.own?.unitPriceNoTax, 2378)
  assert.deepEqual(two.cheapest, { supplierName: 'A T S.A.S', price: 1399 })
  assert.equal(two.median, 2175)
  assert.equal(two.currency, 'UYU')
  assert.equal(two.comparable, 9)
  assert.equal(Math.round((two.ownVsCheapestPct as number) * 10) / 10, 70) // (2378 − 1399) / 1399
  assert.equal(Math.round((two.ownVsMedianPct as number) * 10) / 10, 9.3) // (2378 − 2175) / 2175
  // TENARAI only offered in item 2.
  for (const s of [one, three]) {
    assert.equal(s.own, null)
    assert.equal(s.ownPosition, null)
    assert.equal(s.ownVsMedianPct, null)
  }
  // Item 1's cheapest is the cheapest offer that is not atypical (MKT3c).
  assert.deepEqual([one.cheapest, three.cheapest], [
    { supplierName: 'A T S.A.S', price: 32200 },
    { supplierName: 'LOGISTICA 21 SAS', price: 4500 },
  ])
  // Offers listed by position, the own one marked.
  assert.deepEqual(two.offers.map((o) => o.rankInItem), [1, 2, 3, 4, 5, 6, 7, 8, 9])
  assert.deepEqual(two.offers.filter((o) => o.isOwn).map((o) => o.supplierName), ['TENARAI TECHNOLOGIES S.A.'])
})

test('LOGISTICA 21 SAS: first in items 1 and 3, last (9.º de 9) in item 2', () => {
  const s = summarizeItems(lines('LOGISTICA 21 SAS'))
  // The position counts every offer, the atypical one included.
  assert.deepEqual(s.map((x) => x.ownPosition), ['1.º de 8', '9.º de 9', '1.º de 8'])
  // Its $ 6.450 in item 1 is atypical: compared with the cheapest typical offer ($ 32.200).
  assert.equal(Math.round((s[0].ownVsCheapestPct as number) * 10) / 10, -80)
  assert.equal(s[2].ownVsCheapestPct, 0)
})

test('Mercado line: min, median and count per item', () => {
  const stats = summarizeItems(lines(null)).map(itemOfferStats)
  assert.deepEqual(stats[1], { currency: 'UYU', min: 1399, median: 2175, n: 9 })
  assert.deepEqual(stats[2], { currency: 'UYU', min: 4500, median: (9423.92 + 9500) / 2, n: 8 })
})

test('Mercado line text, apart from the adjudications', () => {
  const stats = itemOfferStats(summarizeItems(lines(null))[1])
  assert.ok(stats)
  assert.equal(offerStatsText(stats), 'Ofertas de este llamado (según tu reporte): mín $ 1.399,00 · mediana $ 2.175,00 · 9 ofertas')
  assert.equal(offerStatsText(stats, 'Ítem 2'), 'Ítem 2: mín $ 1.399,00 · mediana $ 2.175,00 · 9 ofertas')
  assert.equal(offerStatsText({ currency: 'USD', min: 10, median: 10, n: 1 }, 'Ítem 1'), 'Ítem 1: mín U$S 10,00 · mediana U$S 10,00 · 1 oferta')
})

test('several currencies in an item: compared in the company\'s currency (or the most common one)', () => {
  const base = lines('LOGISTICA 21 SAS').filter((l) => l.itemNumber === 3)
  const mixed = base.map((l, i) => (i >= 6 ? { ...l, currency: 'DOLARES AMERICANOS', unitPriceNoTax: 200 + i, rankInItem: i - 5 } : l))
  const [item] = summarizeItems(mixed)
  assert.equal(item.currency, 'UYU')
  assert.equal(item.comparable, 6)
  assert.equal(item.ownPosition, '1.º de 6')
})

test('fill plan: only items with an own price and no price in the quote; never overwrites', () => {
  const summaries = summarizeItems(lines('LOGISTICA 21 SAS'))
  const call = [
    { itemNumber: 1, articleCode: '2182' },
    { itemNumber: 2, articleCode: '74875' },
    { itemNumber: 3, articleCode: '74875' },
  ]
  assert.deepEqual(
    quoteFillPlan(summaries, call, [
      { itemNumber: 1, unitPrice: 7000 }, // has a price: kept
      { itemNumber: 2, unitPrice: null }, // empty line: filled
    ]),
    [
      { itemNumber: 2, articleCode: '74875', unitPrice: 4500, currency: 'UYU', ivaRate: 22 },
      { itemNumber: 3, articleCode: '74875', unitPrice: 4500, currency: 'UYU', ivaRate: 22 },
    ]
  )
  // Not an item of the call, or no own offer: nothing.
  assert.deepEqual(quoteFillPlan(summaries, [{ itemNumber: 9, articleCode: null }], []), [])
  assert.deepEqual(quoteFillPlan(summarizeItems(lines(null)), call, []), [])
})

test('currencies, IVA, counts and the upload checks', () => {
  assert.equal(currencyCode('PESOS URUGUAYOS'), 'UYU')
  assert.equal(currencyCode('DÓLARES AMERICANOS'), 'USD')
  assert.equal(currencyCode('UNIDADES INDEXADAS'), 'UI')
  assert.equal(currencyCode(null), null)
  assert.deepEqual([ivaRateOf('IVA BASICO'), ivaRateOf('IVA MÍNIMO'), ivaRateOf('EXENTO'), ivaRateOf(null)], [22, 10, 0, 22])
  assert.equal(reportCountsText(25, 3), '25 ofertas en 3 ítems')
  assert.equal(reportCountsText(1, 1), '1 oferta en 1 ítem')
  assert.equal(median([3, 1, 2]), 2)
  assert.equal(median([]), null)
  assert.equal(uploadProblem('reporte.xlsx', 1000, new Uint8Array([0x50, 0x4b])), null)
  assert.match(uploadProblem('reporte.xls', 1000) ?? '', /\.xlsx/)
  assert.match(uploadProblem('reporte.xlsx', 6 * 1024 * 1024) ?? '', /5 MB/)
  assert.match(uploadProblem('reporte.xlsx', 10, new Uint8Array([0x25, 0x50])) ?? '', /no parece el reporte/)
})

test('own report prices: the company\'s price per item it offered on (no "Cargá tu precio" hint then)', () => {
  assert.deepEqual(ownReportPrices(summarizeItems(lines('TENARAI TECHNOLOGIES S.A.'))), { 2: { price: 2378, currency: 'UYU' } })
  assert.deepEqual(ownReportPrices(summarizeItems(lines(null))), {})
})

test('1387662 item 1: $ 6.450 vs median $ 40.487,63 is atypical; cheapest typical $ 32.200 (A T S.A.S)', () => {
  const [one, two, three] = summarizeItems(lines('TENARAI TECHNOLOGIES S.A.'))
  // The median keeps every offer, the atypical one included.
  assert.equal(Math.round((one.median as number) * 100) / 100, 40487.63)
  assert.equal(offerStatsText({ currency: 'UYU', min: 1, median: one.median as number, n: 8 }).includes('mediana $ 40.487,63'), true)
  assert.deepEqual(one.atypical.map((o) => [o.supplierName, o.unitPriceNoTax]), [['LOGISTICA 21 SAS', 6450]])
  assert.deepEqual(one.cheapest, { supplierName: 'A T S.A.S', price: 32200 })
  assert.equal(excludedAtypicalText(one), 'Se excluyó 1 oferta atípica ($ 6.450,00, LOGISTICA 21 SAS)')
  // Item 2: LOGISTICA's $ 4.500 is 207 % of the $ 2.175 median, not atypical; nothing excluded.
  assert.deepEqual([two.atypical, two.excludedFromCheapest, excludedAtypicalText(two)], [[], [], null])
  assert.deepEqual(three.atypical, [])
})

test('atypical thresholds: below 30 % or above 300 % of the median', () => {
  assert.equal(isAtypicalPrice(29.9, 100), true)
  assert.equal(isAtypicalPrice(30, 100), false)
  assert.equal(isAtypicalPrice(300, 100), false)
  assert.equal(isAtypicalPrice(300.1, 100), true)
  assert.equal(isAtypicalPrice(null, 100), false)
  assert.equal(isAtypicalPrice(10, null), false)
})
