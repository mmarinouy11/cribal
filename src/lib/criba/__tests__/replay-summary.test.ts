// Run with: npm test (ts-node + Node's built-in test runner).

import assert from 'node:assert/strict'
import test from 'node:test'
import { analysisCostPerCall, capPerRun, summaryTable } from '../replay-summary'

test('cap per run: at most N per original run, best scores first', () => {
  const picks = [
    { tenderId: 'a', runId: 'r1', score: 7 },
    { tenderId: 'b', runId: 'r1', score: 9 },
    { tenderId: 'c', runId: 'r1', score: 8 },
    { tenderId: 'd', runId: 'r2', score: 7 },
  ]
  assert.deepEqual([...capPerRun(picks, 2)].sort(), ['b', 'c', 'd'])
  assert.equal(capPerRun(picks, 0).size, 0)
})

test('analysis cost per promoted call: classification + relevant share × pliego analysis', () => {
  assert.equal(analysisCostPerCall({ classifyUsd: 0.01, conditionsAvgUsd: 0.2, relevantShare: 0.25 }).toFixed(4), '0.0600')
  assert.equal(analysisCostPerCall({ classifyUsd: 0.01, conditionsAvgUsd: null, relevantShare: 0.25 }), 0.01)
})

test('summary table: one line per company, per-day average and totals', () => {
  const table = summaryTable([
    { company: 'Malu panadería', oldPassed: 40, newPassed: 12, triagePromoted: 14, runDays: 7, triageCostUsd: 0.0061, analysisCostUsd: 0.21 },
    { company: 'Tenarai', oldPassed: 1, newPassed: 6, triagePromoted: 3, runDays: 5, triageCostUsd: 0.004, analysisCostUsd: 0.05 },
  ])
  const lines = table.split('\n')
  assert.equal(lines.length, 6)
  assert.match(lines[0], /Empresa\s+│ Filtro viejo │ Keywords nuevas │ \+Triage │ Promovidos\/día │ Costo triage USD │ Costo análisis USD/)
  assert.match(lines[2], /^Malu panadería │\s+40 │\s+12 │\s+\+14 │\s+2\.0 │\s+0\.0061 │\s+0\.2100$/)
  assert.match(lines[5], /^TOTAL\s+│\s+41 │\s+18 │\s+\+17 │\s+2\.4 │\s+0\.0101 │\s+0\.2600$/)
})

test('summary table without triage shows dashes', () => {
  const table = summaryTable([{ company: 'X', oldPassed: 1, newPassed: 2, triagePromoted: null, runDays: 3, triageCostUsd: null, analysisCostUsd: null }])
  assert.match(table.split('\n')[2], /^X\s+│\s+1 │\s+2 │\s+— │\s+— │\s+— │\s+—$/)
})
