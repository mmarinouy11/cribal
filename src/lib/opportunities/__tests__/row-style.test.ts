// Run with: npm test (ts-node + Node's built-in test runner).

import assert from 'node:assert/strict'
import test from 'node:test'
import { closedRowStyle, CLOSED_ROW_BG, CLOSED_TEXT } from '../row-style'
import { isOpportunityClosed } from '../active'

const now = new Date(Date.UTC(2026, 10, 30, 21, 0, 0)) // 18:00 Montevideo
const closed10 = new Date(Date.UTC(2026, 10, 30, 10, 0, 0)) // past
const open20 = new Date(Date.UTC(2026, 10, 30, 20, 0, 0)) // future

test('a closed row gets the muted background and text classes', () => {
  const closed = isOpportunityClosed(closed10, now)
  assert.equal(closed, true)
  const style = closedRowStyle(closed)
  assert.equal(style.row, CLOSED_ROW_BG)
  assert.equal(style.text, CLOSED_TEXT)
})

test('an open row keeps no muted classes', () => {
  const closed = isOpportunityClosed(open20, now)
  assert.equal(closed, false)
  const style = closedRowStyle(closed)
  assert.equal(style.row, '')
  assert.equal(style.text, '')
})

test('a null closing date is not muted (unchanged)', () => {
  const closed = isOpportunityClosed(null, now)
  assert.equal(closed, false)
  assert.deepEqual(closedRowStyle(closed), { row: '', text: '' })
})
