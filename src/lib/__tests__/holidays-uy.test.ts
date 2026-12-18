import assert from 'node:assert/strict'
import test from 'node:test'
import { isUyBusinessDay, isUyHoliday, UY_HOLIDAYS } from '../holidays-uy'
import { getBusinessDaysUntilClosing } from '../urgency-utils'
import { addCivilDays } from '../dates'

// Closings are stored as Montevideo wall time (UTC fields = wall numbers);
// `now` is a real instant (Montevideo = UTC-3).
const wall = (iso: string) => new Date(`${iso}:00Z`)
const at = (montevideo: string) => new Date(new Date(`${montevideo}:00Z`).getTime() + 3 * 3600 * 1000)
const civil = (iso: string) => new Date(`${iso}T00:00:00Z`)

test('holiday list: ISO dates, described, no duplicates', () => {
  for (const h of UY_HOLIDAYS) {
    assert.match(h.date, /^\d{4}-\d{2}-\d{2}$/)
    assert.ok(h.description.length > 0)
  }
  assert.equal(new Set(UY_HOLIDAYS.map((h) => h.date)).size, UY_HOLIDAYS.length)
  assert.ok(isUyHoliday(civil('2026-12-25')))
  assert.ok(isUyHoliday(civil('2027-01-01')))
  assert.ok(!isUyHoliday(civil('2026-12-24')))
})

test('business days: Fri 18/12/2026 → Wed 23/12/2026 = 3', () => {
  assert.equal(getBusinessDaysUntilClosing(wall('2026-12-23T12:00'), at('2026-12-18T09:00')), 3)
})

test('business days: Fri 18/12/2026 → Thu 7/1/2027 = 12 (skips 25/12 and 1/1)', () => {
  assert.equal(getBusinessDaysUntilClosing(wall('2027-01-07T14:00'), at('2026-12-18T09:00')), 12)
})

test('business days: the whole Semana de Turismo 2027 counts 0', () => {
  for (let d = civil('2027-03-22'); d.getTime() <= civil('2027-03-28').getTime(); d = addCivilDays(d, 1)) {
    assert.equal(isUyBusinessDay(d), false, d.toISOString())
  }
  // From Friday 19/3 to the Friday of Turismo (26/3): nothing in between is a business day.
  assert.equal(getBusinessDaysUntilClosing(wall('2027-03-26T12:00'), at('2027-03-19T09:00')), 0)
  // The Monday after Turismo is the first business day.
  assert.equal(getBusinessDaysUntilClosing(wall('2027-03-29T12:00'), at('2027-03-19T09:00')), 1)
})

test('business days: a closing on a holiday does not count that day', () => {
  // Fri 18/12 → Fri 25/12 (Navidad): Mon 21–Thu 24 = 4, same as closing on the 24th.
  const now = at('2026-12-18T09:00')
  assert.equal(getBusinessDaysUntilClosing(wall('2026-12-25T12:00'), now), 4)
  assert.equal(getBusinessDaysUntilClosing(wall('2026-12-24T12:00'), now), 4)
  // Thu 24/12 → Fri 25/12: 0 business days in between (holiday), not 1.
  assert.equal(getBusinessDaysUntilClosing(wall('2026-12-25T12:00'), at('2026-12-24T09:00')), 0)
})
