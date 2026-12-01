// Run with: npm test (ts-node + Node's built-in test runner).

import assert from 'node:assert/strict'
import test from 'node:test'
import { closingCellLabel, formatClosingShort, formatClosedShort } from '../closing-cell'

// now = Mon 30/11/2026 18:00 Montevideo (21:00Z).
const now = new Date(Date.UTC(2026, 10, 30, 21, 0, 0))
const past = new Date(Date.UTC(2026, 10, 30, 10, 0, 0)) // closed today 10:00
const future = new Date(Date.UTC(2026, 11, 4, 12, 0, 0)) // Fri 04/12 12:00

test('null closing → "Sin fecha" kind', () => {
  assert.deepEqual(closingCellLabel(null, now), { kind: 'none' })
})

test('past closing → closed badge', () => {
  assert.deepEqual(closingCellLabel(past, now), { kind: 'closed' })
})

test('past closing of an OFERTADA → "Cerró DD/MM"', () => {
  assert.deepEqual(closingCellLabel(past, now, { ofertada: true }), {
    kind: 'closed-ofertada',
    label: 'Cerró 30/11',
  })
})

test('future closing → formatted primary + secondary + tone', () => {
  const cell = closingCellLabel(future, now)
  assert.equal(cell.kind, 'future')
  if (cell.kind !== 'future') return
  assert.equal(cell.primary, 'Vie 04/12 12:00')
  assert.ok(cell.secondary.length > 0)
  assert.ok(['critical', 'urgent', 'soon', 'normal'].includes(cell.tone))
})

test('formatters read the Montevideo wall-time (UTC fields)', () => {
  assert.equal(formatClosingShort(future), 'Vie 04/12 12:00')
  assert.equal(formatClosedShort(past), 'Cerró 30/11')
})
