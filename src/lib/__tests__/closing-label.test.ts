import assert from 'node:assert/strict'
import test from 'node:test'
import { closingColor, closingLabel, closingTone, CLOSING_TONE_COLOR } from '../closing-label'

// Closings are stored as Montevideo wall time (UTC fields = wall numbers);
// `now` is a real instant (Montevideo = UTC-3).
const wall = (iso: string) => new Date(`${iso}:00Z`)
const at = (montevideo: string) => new Date(new Date(`${montevideo}:00Z`).getTime() + 3 * 3600 * 1000)

test('closingLabel: hoy, mañana, N días hábiles, cerró — never "0 días" nor "1 día"', () => {
  const now = at('2026-12-09T09:00') // Wednesday 09:00
  assert.equal(closingLabel(wall('2026-12-09T12:10'), now), 'Cierra hoy · 12:10')
  assert.equal(closingLabel(wall('2026-12-10T11:00'), now), 'Cierra mañana · 11:00')
  assert.equal(closingLabel(wall('2026-12-11T11:00'), now), 'Cierra en 2 días hábiles') // Friday
  assert.equal(closingLabel(wall('2026-12-16T11:00'), now), 'Cierra en 5 días hábiles')
  // More than 5 business days away: the date, not the count.
  assert.equal(closingLabel(wall('2026-12-17T11:00'), now), 'Cierra el jue 17/12 · 11:00')
  assert.equal(closingLabel(wall('2026-12-21T11:00'), now), 'Cierra el lun 21/12 · 11:00')
  assert.equal(closingLabel(wall('2026-12-09T08:30'), now), 'Cerró el 09/12') // earlier this morning
  assert.equal(closingLabel(wall('2026-12-01T10:00'), now), 'Cerró el 01/12')
})

test('closingLabel: weekends (no business day before a Saturday / Sunday closing)', () => {
  // Friday → Monday: tomorrow is Saturday, so Monday is 1 business day: shown by its date.
  const friday = at('2026-12-11T15:00')
  assert.equal(closingLabel(wall('2026-12-14T10:00'), friday), 'Cierra el lun 14/12 · 10:00')
  assert.equal(closingLabel(wall('2026-12-12T10:00'), friday), 'Cierra mañana · 10:00') // Saturday
  assert.equal(closingLabel(wall('2026-12-15T10:00'), friday), 'Cierra en 2 días hábiles') // Tuesday
  // Thursday → Saturday: 1 business day (Friday): its date, never "en 1 día".
  assert.equal(closingLabel(wall('2026-12-12T10:00'), at('2026-12-10T15:00')), 'Cierra el sáb 12/12 · 10:00')
  for (const label of [closingLabel(wall('2026-12-14T10:00'), friday), closingLabel(wall('2026-12-13T10:00'), friday)]) {
    assert.ok(!/\b[01] d[ií]as?\b/.test(label), label)
  }
})

test('closingLabel with UY holidays: 18/12 digest (25/12 and 1/1 in between)', () => {
  const now = at('2026-12-18T09:00') // Friday
  assert.equal(closingLabel(wall('2026-12-21T12:00'), now), 'Cierra el lun 21/12 · 12:00') // next business day
  assert.equal(closingLabel(wall('2026-12-23T12:00'), now), 'Cierra en 3 días hábiles')
  assert.equal(closingLabel(wall('2026-12-28T12:00'), now), 'Cierra en 5 días hábiles') // Navidad skipped
  assert.equal(closingLabel(wall('2027-01-07T14:00'), now), 'Cierra el jue 7/1 · 14:00') // 12 business days
  // The day after Navidad as seen on Thursday 24/12: 1 business day → its date.
  assert.equal(closingLabel(wall('2026-12-28T10:00'), at('2026-12-24T09:00')), 'Cierra el lun 28/12 · 10:00')
})

test('closing tone and colour: Crítico ≤ 1 business day red, Urgente 2–3 orange, Normal > 3 blue; "8 días hábiles" is not red', () => {
  const now = at('2026-12-09T09:00')
  assert.equal(closingTone(wall('2026-12-10T11:00'), now), 'CRITICO')
  assert.equal(closingTone(wall('2026-12-11T11:00'), now), 'URGENTE')
  assert.equal(closingTone(wall('2026-12-21T11:00'), now), 'NORMAL')
  assert.equal(closingColor(wall('2026-12-21T11:00'), now), CLOSING_TONE_COLOR.NORMAL)
  assert.notEqual(closingColor(wall('2026-12-21T11:00'), now), '#dc2626')
  assert.equal(closingTone(wall('2026-12-01T10:00'), now), null)
})
