// Run with: npm test (ts-node + Node's built-in test runner).

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { referenceStats, withoutOutliers, type MarketLine } from '../award-matching'
import { percentile, priceBarModel } from '../price-bar'

const block: MarketLine[] = JSON.parse(readFileSync(join(__dirname, 'fixtures', '7044-18000-btu.json'), 'utf8'))

test('7044 / 18.000 BTU bar: scale without outliers, band = P25–P75, median and last marks', () => {
  const { kept } = withoutOutliers(block)
  const model = priceBarModel(kept, referenceStats(kept)[0])
  assert.ok(model)
  // Prices kept: 17.200 / 18.450 / 19.605,90 / 20.990 / 21.900.
  assert.deepEqual([model.min, model.max], [17200, 21900])
  assert.deepEqual(model.band, { low: 18450, high: 20990, lowPct: (1250 / 4700) * 100, highPct: (3790 / 4700) * 100 })
  assert.equal(model.median?.value, 19605.9)
  assert.deepEqual(model.last, { value: 21900, pct: 100, date: '2026-11-26T00:00:00.000Z' })
  assert.deepEqual(model.points, [])
  assert.equal(model.yourPrice, null)
})

test('1–2 prices: no band nor marks, only the points; no prices: no bar', () => {
  const two = block.slice(1, 3)
  const model = priceBarModel(two, referenceStats(two)[0])
  assert.equal(model?.band, null)
  assert.equal(model?.median, null)
  assert.deepEqual(
    model?.points.map((p) => [p.value, p.pct]),
    [
      [21900, 100],
      [19605.9, 0],
    ]
  )
  const one = block.slice(2, 3)
  assert.deepEqual(priceBarModel(one, referenceStats(one)[0])?.points.map((p) => p.pct), [50])
  assert.equal(priceBarModel([], null), null)
})

test('"Tu precio" (for MKT2) is positioned and flagged when outside the scale', () => {
  const { kept } = withoutOutliers(block)
  const ref = referenceStats(kept)[0]
  assert.deepEqual(priceBarModel(kept, ref, 19550)?.yourPrice, { value: 19550, pct: (2350 / 4700) * 100, outside: null })
  assert.equal(priceBarModel(kept, ref, 15000)?.yourPrice?.outside, 'below')
  assert.equal(priceBarModel(kept, ref, 25000)?.yourPrice?.pct, 100)
})

test('percentile interpolation', () => {
  assert.equal(percentile([10, 20, 30, 40], 25), 17.5)
  assert.equal(percentile([10], 75), 10)
  assert.equal(percentile([], 50), 0)
})
