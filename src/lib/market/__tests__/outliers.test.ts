// Run with: npm test (ts-node + Node's built-in test runner).

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { outlierIndexes, referenceStats, type MarketLine } from '../award-matching'
import { refineItemMarket } from '../analysis-doc'

// Real data of CD 7044/2026 (ARCE award lines). Only 1393362 has a known award id;
// the other ids are labels and their urls are empty.
const fixture = (name: string): MarketLine[] =>
  JSON.parse(readFileSync(join(__dirname, 'fixtures', name), 'utf8'))
const block = fixture('7044-18000-btu.json')
const block12 = fixture('7044-12000-btu.json')

const item = (characteristics: Record<string, string>) => ({
  itemNumber: 1,
  name: 'EQUIPO DE AIRE ACONDICIONADO SPLIT',
  articleCode: '4472',
  quantity: '7,00 UNIDAD',
  unit: 'UNIDAD',
  characteristics,
})

test('7044 / 18.000 BTU: $ 5.500 and $ 83.579,42 are outliers; the reference is recomputed without them', () => {
  // With every price the range was distorted (5.500 – 83.579,42).
  const all = referenceStats(block)[0]
  assert.equal(all.median, 19605.9)
  assert.deepEqual([all.min, all.max, all.n], [5500, 83579.42, 8])

  const outliers = outlierIndexes(block)
  assert.deepEqual(
    outliers.map((i) => block[i].unitPriceNoTax),
    [5500, 83579.42]
  )
  // The MTOP award with installation (1393362) is NOT atypical.
  assert.ok(!outliers.some((i) => block[i].awardId === '1393362'))

  const refined = refineItemMarket({
    item: item({ Potencia: '18000 BTU / H' }),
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
    n: 6,
    median: 19605.9,
    min: 17614.75,
    max: 22688.53,
    last: { date: '2026-12-09T00:00:00.000Z', price: 21303.27 },
  })
})

test('7044 / 12.000 BTU: $ 5.500 is an outlier; median 13.114,75 over 3 prices', () => {
  assert.deepEqual(
    outlierIndexes(block12).map((i) => block12[i].unitPriceNoTax),
    [5500]
  )
  const refined = refineItemMarket({
    item: item({ Potencia: '12000 BTU / H' }),
    exact: block12,
    sameArticle: [],
    excluded: [],
    reference: null,
    sameArticleReference: null,
  })
  assert.equal(refined.reference?.median, 13114.75)
  assert.equal(refined.reference?.n, 3)
  assert.deepEqual([refined.reference?.min, refined.reference?.max], [10300, 13434.43])
  assert.deepEqual(refined.reference?.last, { date: '2026-12-08T00:00:00.000Z', price: 10300 })
})

test('with fewer than 4 prices nothing is flagged', () => {
  const three = [block[0], block[3], block[6]] // 21.303,27 / 5.500 / 83.579,42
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
