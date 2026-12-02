// Run with: npm test (ts-node + Node's built-in test runner).
// Thresholds of the single app-wide urgency scale (used by the timeline, ficha,
// "Atención requerida" and the lists' "Cierra" tone).

import assert from 'node:assert/strict'
import test from 'node:test'
import { urgencyLevel, URGENCY_META } from '@/lib/urgency-utils'

// now = martes 01/12/2026 11:00 Montevideo (14:00Z).
const now = new Date('2026-12-01T14:00:00Z')
// Stored ARCE closings (UTC fields = Montevideo wall numbers).
const tomorrow = new Date(Date.UTC(2026, 11, 2, 10, 0, 0)) // 02/12 → 1 día hábil
const inThree = new Date(Date.UTC(2026, 11, 3, 10, 0, 0)) // 03/12 → 2 días hábiles
const nextWeek = new Date(Date.UTC(2026, 11, 7, 10, 0, 0)) // 07/12 → 4 días hábiles
const past = new Date(Date.UTC(2026, 10, 30, 10, 0, 0)) // already closed

test('≤1 business day → CRITICO', () => {
  assert.equal(urgencyLevel(tomorrow, now), 'CRITICO')
})

test('2–3 business days → URGENTE', () => {
  assert.equal(urgencyLevel(inThree, now), 'URGENTE')
})

test('>3 business days → NORMAL', () => {
  assert.equal(urgencyLevel(nextWeek, now), 'NORMAL')
})

test('no date or already closed → null', () => {
  assert.equal(urgencyLevel(null, now), null)
  assert.equal(urgencyLevel(past, now), null)
})

test('every level has a colour and legend', () => {
  for (const key of ['CRITICO', 'URGENTE', 'NORMAL'] as const) {
    assert.match(URGENCY_META[key].color, /^#[0-9a-f]{6}$/i)
    assert.ok(URGENCY_META[key].legend.includes('día'))
  }
})
