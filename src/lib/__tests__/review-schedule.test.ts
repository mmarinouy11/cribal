// Run with: npm test (ts-node + Node's built-in test runner).

import assert from 'node:assert/strict'
import test from 'node:test'
import { formatLastReviewLabel, formatNextReviewLabel } from '../review-schedule'

// Scheduled runs are weekdays 12:00 Montevideo (15:00Z). "now" below is a Monday.
// Mon 30/11/2026 10:00 Montevideo = 13:00Z.
const monday10 = new Date(Date.UTC(2026, 10, 30, 13, 0, 0))

test('last review today → "hoy HH:mm" (Montevideo)', () => {
  // Same Montevideo day as monday10, at 09:00 Montevideo (12:00Z).
  const instant = new Date(Date.UTC(2026, 10, 30, 12, 0, 0))
  assert.equal(formatLastReviewLabel(instant, monday10), 'hoy 09:00')
})

test('last review yesterday → "ayer HH:mm"', () => {
  // Sun 29/11 12:00 Montevideo = 15:00Z.
  const instant = new Date(Date.UTC(2026, 10, 29, 15, 0, 0))
  assert.equal(formatLastReviewLabel(instant, monday10), 'ayer 12:00')
})

test('older last review → "DD/MM HH:mm"', () => {
  // Fri 27/11 12:00 Montevideo = 15:00Z.
  const instant = new Date(Date.UTC(2026, 10, 27, 15, 0, 0))
  assert.equal(formatLastReviewLabel(instant, monday10), '27/11 12:00')
})

test('next review before noon today → "hoy 12:00"', () => {
  // monday10 is 10:00 Montevideo, before the 12:00 run.
  assert.equal(formatNextReviewLabel(monday10), 'hoy 12:00')
})

test('next review after noon today → "mañana 12:00" (Tue)', () => {
  // Mon 30/11 14:00 Montevideo = 17:00Z, after the run.
  const mondayAfternoon = new Date(Date.UTC(2026, 10, 30, 17, 0, 0))
  assert.equal(formatNextReviewLabel(mondayAfternoon), 'mañana 12:00')
})

test('Friday after noon → next is "lunes 12:00" (weekend skipped)', () => {
  // Fri 04/12/2026 14:00 Montevideo = 17:00Z.
  const fridayAfternoon = new Date(Date.UTC(2026, 11, 4, 17, 0, 0))
  assert.equal(formatNextReviewLabel(fridayAfternoon), 'lunes 12:00')
})
