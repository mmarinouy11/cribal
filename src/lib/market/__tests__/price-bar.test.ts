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

test('"Tu precio" inside min–max: positioned on the plain scale', () => {
  const { kept } = withoutOutliers(block)
  const ref = referenceStats(kept)[0]
  const model = priceBarModel(kept, ref, 19550)
  assert.deepEqual(model?.yourPrice, {
    value: 19550,
    pct: ((19550 - 17614.75) / (22688.53 - 17614.75)) * 100,
    outside: null,
  })
  assert.deepEqual([model?.scaleMin, model?.scaleMax], [17614.75, 22688.53])
  assert.deepEqual(model?.range, { lowPct: 0, highPct: 100 })
})

test('"Tu precio" outside min–max: the scale is extended (5 % margin) instead of sticking to the edge', () => {
  const { kept } = withoutOutliers(block)
  const ref = referenceStats(kept)[0]
  const above = priceBarModel(kept, ref, 25000)
  assert.ok(above?.yourPrice)
  assert.equal(above.yourPrice.outside, 'above')
  // Span 17.614,75 – 25.000 → margin 369,26; scale up to 25.369,26.
  assert.equal(above.scaleMin, 17614.75)
  assert.equal(above.scaleMax.toFixed(2), '25369.26')
  assert.ok(above.yourPrice.pct > 90 && above.yourPrice.pct < 100)
  assert.ok(above.range.highPct < above.yourPrice.pct) // the market max is left of it
  assert.equal(above.min, 17614.75) // labels keep the market's min / max
  assert.equal(above.max, 22688.53)

  const below = priceBarModel(kept, ref, 15000)
  assert.ok(below?.yourPrice)
  assert.equal(below.yourPrice.outside, 'below')
  assert.ok(below.scaleMin < 15000)
  assert.ok(below.yourPrice.pct > 0 && below.yourPrice.pct < 10)
  assert.ok(below.range.lowPct > below.yourPrice.pct)
  // The market marks move with the scale.
  assert.ok((below.median?.pct ?? 0) > 50)
})

test('percentile interpolation', () => {
  assert.equal(percentile([10, 20, 30, 40], 25), 17.5)
  assert.equal(percentile([10], 75), 10)
  assert.equal(percentile([], 50), 0)
})
