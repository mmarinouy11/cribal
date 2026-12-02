// Run with: npm test (ts-node + Node's built-in test runner).

import assert from 'node:assert/strict'
import test from 'node:test'
import { timelineUrgency, TIMELINE_TONE_COLOR } from '../timeline'

test('≤1 business day → crítico', () => {
  assert.equal(timelineUrgency(0), 'critical')
  assert.equal(timelineUrgency(1), 'critical')
})

test('2–3 business days → urgente', () => {
  assert.equal(timelineUrgency(2), 'urgent')
  assert.equal(timelineUrgency(3), 'urgent')
})

test('more than 3 business days → normal', () => {
  assert.equal(timelineUrgency(4), 'normal')
  assert.equal(timelineUrgency(10), 'normal')
})

test('every tone has a colour', () => {
  for (const tone of ['critical', 'urgent', 'normal'] as const) {
    assert.match(TIMELINE_TONE_COLOR[tone], /^#[0-9a-f]{6}$/i)
  }
})
