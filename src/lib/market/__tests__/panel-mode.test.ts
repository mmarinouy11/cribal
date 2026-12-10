// Run with: npm test (ts-node + Node's built-in test runner).

import assert from 'node:assert/strict'
import test from 'node:test'
import { marketPanelMode, pendingSettled, type AnalysisSnapshot, type PanelMode } from '../panel-mode'

const old: AnalysisSnapshot = { id: 'a1', state: 'done' }
const fresh = (state: AnalysisSnapshot['state']): AnalysisSnapshot => ({ id: 'a2', state })
const results = (source: 'current' | 'previous', refreshing: boolean, failure: 'error' | 'interrupted' | null = null): PanelMode => ({
  kind: 'results',
  source,
  refreshing,
  failure,
})

test('"Volver a analizar": the data never disappear, they are dimmed until the new ones replace them', () => {
  // Each step of the real sequence, as the panel sees it.
  const steps: PanelMode[] = [
    marketPanelMode(old, false, false), // before the click
    marketPanelMode(old, false, true), // click: optimistic, server not caught up yet
    marketPanelMode(fresh('running'), true, true), // the refresh shows the new running row
    marketPanelMode(fresh('running'), true, false), // pending settled (same id)
    marketPanelMode(fresh('done'), false, false), // the job finished
  ]
  assert.deepEqual(steps, [
    results('current', false),
    results('current', true),
    results('previous', true),
    results('previous', true),
    results('current', false),
  ])
  // Never an empty or progress-only screen in between.
  assert.ok(steps.every((s) => s.kind === 'results'))
})

test('a failed re-analysis restores the previous data with the error', () => {
  assert.deepEqual(marketPanelMode(fresh('error'), true, false), results('previous', false, 'error'))
  assert.deepEqual(marketPanelMode(fresh('interrupted'), true, false), results('previous', false, 'interrupted'))
})

test('first analysis: progress, then results; failure without previous data', () => {
  assert.deepEqual(marketPanelMode(null, false, false), { kind: 'empty' })
  assert.deepEqual(marketPanelMode(null, false, true), { kind: 'progress' })
  assert.deepEqual(marketPanelMode(fresh('running'), false, false), { kind: 'progress' })
  assert.deepEqual(marketPanelMode(fresh('done'), false, false), results('current', false))
  assert.deepEqual(marketPanelMode(fresh('error'), false, false), { kind: 'failed', state: 'error' })
})

test('the optimistic flag settles only when the server shows the started analysis', () => {
  assert.equal(pendingSettled('a2', old), false)
  assert.equal(pendingSettled('a2', fresh('running')), true)
  assert.equal(pendingSettled(null, fresh('running')), false)
})
