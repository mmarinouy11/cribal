// Run with: npm test (ts-node + Node's built-in test runner).
// The Montevideo "today" bug: day-level logic must use the Montevideo calendar day,
// never the server's UTC day. These two clocks are the SAME Montevideo day
// (martes 01/12/2026) but different UTC days, and must give identical results.

import assert from 'node:assert/strict'
import test from 'node:test'
import { montevideoToday, montevideoStartOfTodayInstant } from '../dates'
import { formatSpanishDate } from '../format'
import { getBusinessDaysUntilClosing } from '../urgency-utils'

// 02/12 00:30 UTC = 01/12 21:30 Montevideo (the reported failing moment).
const clockLate = new Date('2026-12-02T00:30:00Z')
// 01/12 14:00 UTC = 01/12 11:00 Montevideo.
const clockDay = new Date('2026-12-01T14:00:00Z')

// Stored ARCE closings: UTC fields = Montevideo wall numbers.
const closingWed = new Date(Date.UTC(2026, 11, 2, 10, 0, 0)) // 02/12 10:00
const closingThu = new Date(Date.UTC(2026, 11, 3, 13, 0, 0)) // 03/12 13:00
const closingNextMon = new Date(Date.UTC(2026, 11, 7, 10, 0, 0)) // 07/12 10:00

test('montevideoToday is 01/12 for both clocks', () => {
  for (const now of [clockLate, clockDay]) {
    const today = montevideoToday(now)
    assert.equal(today.getUTCFullYear(), 2026)
    assert.equal(today.getUTCMonth(), 11) // December
    assert.equal(today.getUTCDate(), 1)
  }
})

test('montevideoStartOfTodayInstant is 01/12 03:00Z (Montevideo midnight)', () => {
  assert.equal(montevideoStartOfTodayInstant(clockLate).toISOString(), '2026-12-01T03:00:00.000Z')
})

test('header date reads "martes, 1 de diciembre de 2026" for both clocks', () => {
  assert.equal(formatSpanishDate(clockLate), 'martes, 1 de diciembre de 2026')
  assert.equal(formatSpanishDate(clockDay), 'martes, 1 de diciembre de 2026')
})

test('business days until closing: both clocks identical', () => {
  for (const now of [clockLate, clockDay]) {
    assert.equal(getBusinessDaysUntilClosing(closingWed, now), 1) // mañana
    assert.equal(getBusinessDaysUntilClosing(closingThu, now), 2)
    assert.equal(getBusinessDaysUntilClosing(closingNextMon, now), 4) // weekend skipped
  }
})
