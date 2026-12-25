// Run with: npm test (ts-node + Node's built-in test runner).
//
// MKT3c: the company's price vs the winner's, with the real 1387662 offers
// report (Tenarai offered only in item 2, at $ 2.378) and its adjudication.

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { parseOfferReport } from '../../offer-report/parse'
import { ownReportPrices, summarizeItems, type OfferLine } from '../../offer-report/view'
import { itemResults, type AwardLineRow } from '../award'
import { bidItemsFrom } from '../bid-evidence'
import { winnerComparisons, withReportPrices } from '../view'

const OWN = 'TENARAI TECHNOLOGIES S.A.'
const report = parseOfferReport(
  readFileSync(join(__dirname, '..', '..', 'offer-report', '__tests__', 'fixtures', 'reporte-ofertas-sice-real.xlsx'))
)
const lines: OfferLine[] = report.items.flatMap((i) =>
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
    isOwn: o.supplierName === OWN,
  }))
)

const award = (itemNumber: number, supplierName: string, supplierRut: string, unitPriceNoTax: number): AwardLineRow => ({
  itemNumber,
  articleCode: null,
  supplierName,
  supplierRut,
  unitPriceNoTax,
  currency: 'UYU',
  quantity: null,
  variation: null,
  resolution: null,
  awardedAt: null,
})
const AWARD_1387662 = [
  award(2, 'URUDATA S.A.', '211801770015', 1421.51),
  award(3, 'TELEMOVIL URUGUAY S.A', '211406340011', 6609.84),
]

function results() {
  const bidItems = bidItemsFrom({
    quote: [],
    report: { ownSupplierName: OWN, lines: lines.map((l) => ({ itemNumber: l.itemNumber, supplierName: l.supplierName })) },
  })
  const raw = itemResults(AWARD_1387662, { rut: '216526000014', legalName: 'Tenarai Technologies S.A.' }, [], bidItems, [1, 2, 3])
  return withReportPrices(raw, ownReportPrices(summarizeItems(lines)))
}

test('1387662 item 2: $ 2.378 vs URUDATA $ 1.421,51 → +67,3 % (price from the report, no quote)', () => {
  const r = results()
  const two = r.find((x) => x.itemNumber === 2)
  assert.deepEqual([two?.result, two?.ownPrice, two?.ownCurrency, two?.diffPct], ['PERDIDO', 2378, 'UYU', 67.3])
  // Not offered: no own price, no gap.
  assert.deepEqual(
    r.filter((x) => x.itemNumber !== 2).map((x) => [x.itemNumber, x.result, x.ownPrice, x.diffPct]),
    [
      [1, 'NO_OFERTADO', null, null],
      [3, 'NO_OFERTADO', null, null],
    ]
  )
  // The item card: "Precio ganador" and "Vs. ganador", only for the item it lost.
  assert.deepEqual(winnerComparisons(r), {
    2: { supplierName: 'URUDATA S.A.', price: 1421.51, currency: 'UYU', vsWinnerPct: 67.3 },
  })
})

test('a quote price wins over the report; another currency gives no gap', () => {
  const raw = results().map((x) => (x.itemNumber === 2 ? { ...x, ownPrice: 2000, ownCurrency: 'UYU', diffPct: 40.7 } : x))
  assert.equal(withReportPrices(raw, { 2: { price: 2378, currency: 'UYU' } })[1].ownPrice, 2000)
  const usd = withReportPrices(
    results().map((x) => ({ ...x, ownPrice: null, ownCurrency: null, diffPct: null })),
    { 2: { price: 60, currency: 'USD' } }
  )
  assert.equal(usd[1].diffPct, null)
  assert.equal(winnerComparisons(usd)[2].vsWinnerPct, null)
})
