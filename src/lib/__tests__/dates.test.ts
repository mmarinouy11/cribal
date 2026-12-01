// Run with: npm test (ts-node + Node's built-in test runner).

import assert from 'node:assert/strict'
import test from 'node:test'
import {
  isClosingInPast,
  closingInstantMs,
  closingCutoffForNow,
  formatClosingDateTime,
} from '../dates'

// Closing dates are stored as the Montevideo wall-clock time with UTC fields equal
// to the wall numbers (e.g. a 12:00 Montevideo closing is 2026-11-30T12:00:00Z).
// The real instant is 3h later (15:00Z).

test('the true closing instant is the stored wall time + 3h', () => {
  const stored = new Date(Date.UTC(2026, 10, 30, 12, 0, 0)) // 12:00Z = 12:00 Montevideo
  assert.equal(closingInstantMs(stored), Date.UTC(2026, 10, 30, 15, 0, 0))
})

test('a tender closing later today is NOT treated as closed', () => {
  const stored = new Date(Date.UTC(2026, 10, 30, 12, 0, 0)) // closes 12:00 Montevideo (15:00Z)
  // Real now 14:00Z = 11:00 Montevideo — one hour before the close.
  const now = new Date(Date.UTC(2026, 10, 30, 14, 0, 0))
  assert.equal(isClosingInPast(stored, now), false)
})

test('a tender whose closing instant has passed is treated as closed', () => {
  const stored = new Date(Date.UTC(2026, 10, 30, 12, 0, 0)) // 15:00Z real
  const now = new Date(Date.UTC(2026, 10, 30, 16, 0, 0)) // 13:00 Montevideo, after close
  assert.equal(isClosingInPast(stored, now), true)
})

test('closingCutoffForNow keeps a tender closing later today "active"', () => {
  // The DB "notExpired" filter is `closingDate >= closingCutoffForNow(now)`; it
  // must match !isClosingInPast so UI badges/lists agree with the detail ficha.
  const stored = new Date(Date.UTC(2026, 10, 30, 12, 0, 0)) // closes 12:00 Montevideo (15:00Z)
  const now = new Date(Date.UTC(2026, 10, 30, 14, 0, 0)) // 11:00 Montevideo, before close
  const cutoff = closingCutoffForNow(now)
  // Still active in the DB filter, and consistent with isClosingInPast.
  assert.equal(stored.getTime() >= cutoff.getTime(), true)
  assert.equal(isClosingInPast(stored, now), false)

  const later = new Date(Date.UTC(2026, 10, 30, 16, 0, 0)) // after the real close
  assert.equal(stored.getTime() >= closingCutoffForNow(later).getTime(), false)
  assert.equal(isClosingInPast(stored, later), true)
})

test('formatClosingDateTime renders the stored wall time in 24h, no a.m./p.m.', () => {
  const stored = new Date(Date.UTC(2026, 10, 26, 13, 30, 0)) // 26/11/2026 13:30 wall time
  assert.equal(formatClosingDateTime(stored), '26/11/2026 13:30')
})

test('formatClosingDateTime pads single digits and handles null', () => {
  assert.equal(formatClosingDateTime(new Date(Date.UTC(2026, 0, 2, 9, 5, 0))), '02/01/2026 09:05')
  assert.equal(formatClosingDateTime(null), '—')
})
