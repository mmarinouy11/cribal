// Run with: npm test (ts-node + Node's built-in test runner).
// Tests the predicate that drives the "Cerrada" badge (isOpportunityClosed). The
// badge renders iff this is true; it is independent of status, so a worked status
// that already closed is also marked.

import assert from 'node:assert/strict'
import test from 'node:test'
import { isOpportunityClosed } from '../active'

// Closings stored as the Montevideo wall time (UTC fields = wall numbers); "now" is
// today 18:00 Montevideo (21:00Z).
const now = new Date(Date.UTC(2026, 10, 30, 21, 0, 0))
const closedToday10 = new Date(Date.UTC(2026, 10, 30, 10, 0, 0)) // 10:00 Montevideo → past
const openToday20 = new Date(Date.UTC(2026, 10, 30, 20, 0, 0)) // 20:00 Montevideo → future

test('a closed opportunity shows the badge', () => {
  assert.equal(isOpportunityClosed(closedToday10, now), true)
})

test('an open opportunity shows no badge', () => {
  assert.equal(isOpportunityClosed(openToday20, now), false)
})

test('a closed opportunity is marked regardless of status (e.g. OFERTADA)', () => {
  // The badge is independent of status, so a worked OFERTADA that already closed
  // still gets the badge next to its status.
  assert.equal(isOpportunityClosed(closedToday10, now), true)
})

test('a null closing date (unknown) shows no badge', () => {
  assert.equal(isOpportunityClosed(null, now), false)
})
