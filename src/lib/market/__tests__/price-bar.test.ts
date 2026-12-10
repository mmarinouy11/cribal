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
  // Prices kept: 17.614,75 / 18.110,66 / 18.720 / 20.491,80 / 21.303,27 / 22.688,53.
  assert.deepEqual([model.min, model.max], [17614.75, 22688.53])
  // "Rango habitual: $ 18.263,00 – $ 21.100,40".
  assert.ok(model.band)
  assert.equal(model.band.low.toFixed(2), '18263.00')
  assert.equal(model.band.high.toFixed(2), '21100.40')
  assert.equal(model.median?.value, 19605.9)
  assert.equal(model.last?.value, 21303.27)
  assert.equal(model.last?.date, '2026-12-09T00:00:00.000Z')
  assert.deepEqual(model.points, [])
  assert.equal(model.yourPrice, null)
})

test('1–2 prices: no band nor marks, only the points; no prices: no bar', () => {
  const two = block.slice(0, 2) // the two MTOP lines of 09/12
  const model = priceBarModel(two, referenceStats(two)[0])
  assert.equal(model?.band, null)
  assert.equal(model?.median, null)
  assert.deepEqual(
    model?.points.map((p) => [p.value, p.pct]),
    [
      [21303.27, 100],
      [17614.75, 0],
    ]
  )
  const one = block.slice(2, 3)
  assert.deepEqual(priceBarModel(one, referenceStats(one)[0])?.points.map((p) => p.pct), [50])
  assert.equal(priceBarModel([], null), null)
})

test('"Tu precio" (for MKT2) is positioned and flagged when outside the scale', () => {
  const { kept } = withoutOutliers(block)
  const ref = referenceStats(kept)[0]
  assert.deepEqual(priceBarModel(kept, ref, 19550)?.yourPrice, {
    value: 19550,
    pct: ((19550 - 17614.75) / (22688.53 - 17614.75)) * 100,
    outside: null,
  })
  assert.equal(priceBarModel(kept, ref, 15000)?.yourPrice?.outside, 'below')
  assert.equal(priceBarModel(kept, ref, 25000)?.yourPrice?.pct, 100)
})

test('percentile interpolation', () => {
  assert.equal(percentile([10, 20, 30, 40], 25), 17.5)
  assert.equal(percentile([10], 75), 10)
  assert.equal(percentile([], 50), 0)
})
