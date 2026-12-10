// Run with: npm test (ts-node + Node's built-in test runner).

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { outlierIndexes, referenceStats, type MarketLine } from '../award-matching'
import { refineItemMarket } from '../analysis-doc'

const block: MarketLine[] = JSON.parse(readFileSync(join(__dirname, 'fixtures', '7044-18000-btu.json'), 'utf8'))

test('7044 / 18.000 BTU: $ 5.500 and $ 83.579,42 are outliers; the reference is recomputed without them', () => {
  // With every price the reference was distorted (median 19.605,90, range 5.500 – 83.579,42).
  const all = referenceStats(block)[0]
  assert.equal(all.median, 19605.9)
  assert.deepEqual([all.min, all.max, all.n], [5500, 83579.42, 7])

  const outliers = outlierIndexes(block)
  assert.deepEqual(
    outliers.map((i) => block[i].unitPriceNoTax),
    [83579.42, 5500]
  )

  const refined = refineItemMarket({
    item: { itemNumber: 1, name: 'EQUIPO DE AIRE ACONDICIONADO SPLIT', articleCode: '4472', quantity: '7,00 UNIDAD', unit: 'UNIDAD' },
    exact: block,
    sameArticle: [],
    excluded: [],
    reference: all,
    sameArticleReference: null,
  })
  assert.deepEqual(refined.outliers, outliers)
  assert.deepEqual(refined.reference, {
    unit: 'UNIDAD',
    currency: 'UYU',
    n: 5,
    median: 19605.9,
    min: 17200,
    max: 21900,
    // The newest adjudication (1393362, 83.579,42) is an outlier: "última" is the next one.
    last: { date: '2026-11-26T00:00:00.000Z', price: 21900 },
  })
})

test('with fewer than 4 prices nothing is flagged', () => {
  const three = [block[0], block[2], block[6]] // 83.579,42 / 19.605,90 / 5.500
  assert.deepEqual(outlierIndexes(three), [])
})

test('the rule is generic: furniture prices too', () => {
  const chair = (price: number, i: number): MarketLine => ({
    ...block[0],
    articleCode: '4021',
    name: 'SILLA DE OFICINA',
    characteristics: { Tipo: 'GIRATORIA' },
    variation: `MODELO ${i}`,
    unitPriceNoTax: price,
    awardId: `S${i}`,
  })
  const chairs = [6200, 5400, 6380, 5900, 950, 14100].map(chair)
  // Median of all 6 = 6050: 950 < 3025 and 14100 > 12100 are outliers.
  assert.deepEqual(
    outlierIndexes(chairs).map((i) => chairs[i].unitPriceNoTax),
    [950, 14100]
  )
})

test('outliers are judged per unit and currency, never across them', () => {
  const usd = block.slice(1, 4).map((l) => ({ ...l, currency: 'USD', unitPriceNoTax: 500 }))
  const mixed = [...block.slice(1, 4), ...usd, { ...block[1], currency: 'USD', unitPriceNoTax: 5000 }]
  // UYU has 3 prices (not judged); USD has 4 → 5000 > 2 × 500.
  assert.deepEqual(
    outlierIndexes(mixed).map((i) => [mixed[i].currency, mixed[i].unitPriceNoTax]),
    [['USD', 5000]]
  )
})
