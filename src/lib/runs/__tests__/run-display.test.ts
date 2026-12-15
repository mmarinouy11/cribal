// Run with: npm test (ts-node + Node's built-in test runner).

import assert from 'node:assert/strict'
import test from 'node:test'
import { closedBeforeAiLabel, deriveRunType, runFunnelStages, RUN_TYPE_LABEL } from '../run-display'

// Scheduled hour is 12:00 Montevideo (15:00Z).
const SCHEDULED = 12

test('onboarding run → "Registro inicial"', () => {
  const type = deriveRunType({ kind: 'onboarding', startedAt: new Date() }, SCHEDULED)
  assert.equal(type, 'inicial')
  assert.equal(RUN_TYPE_LABEL[type], 'Registro inicial')
})

test('stored trigger wins over the time heuristic', () => {
  // A SCHEDULED run started far from noon is still "Revisión diaria".
  const offHour = new Date(Date.UTC(2026, 10, 30, 21, 0, 0)) // 18:00 Montevideo
  assert.equal(deriveRunType({ kind: 'pipeline', trigger: 'SCHEDULED', startedAt: offHour }, SCHEDULED), 'diaria')
  // A MANUAL run started near noon is still "Manual".
  const noon = new Date(Date.UTC(2026, 10, 30, 15, 0, 0)) // 12:00 Montevideo
  assert.equal(deriveRunType({ kind: 'pipeline', trigger: 'MANUAL', startedAt: noon }, SCHEDULED), 'manual')
  // ONBOARDING trigger → "Registro inicial".
  assert.equal(deriveRunType({ kind: 'pipeline', trigger: 'ONBOARDING', startedAt: noon }, SCHEDULED), 'inicial')
})

test('null trigger falls back to the time heuristic (old runs)', () => {
  const noon = new Date(Date.UTC(2026, 10, 30, 15, 0, 0)) // Mon 12:00 Montevideo
  assert.equal(deriveRunType({ kind: 'pipeline', trigger: null, startedAt: noon }, SCHEDULED), 'diaria')
})

test('weekday run near the scheduled hour → "Revisión diaria"', () => {
  // Mon 30/11/2026 12:10 Montevideo = 15:10Z.
  const startedAt = new Date(Date.UTC(2026, 10, 30, 15, 10, 0))
  assert.equal(deriveRunType({ kind: 'pipeline', startedAt }, SCHEDULED), 'diaria')
})

test('weekday run far from the scheduled hour → "Manual"', () => {
  // Mon 30/11/2026 18:00 Montevideo = 21:00Z (well outside the ±90min window).
  const startedAt = new Date(Date.UTC(2026, 10, 30, 21, 0, 0))
  assert.equal(deriveRunType({ kind: 'pipeline', startedAt }, SCHEDULED), 'manual')
})

test('weekend run at the scheduled hour → "Manual" (cron never runs on weekends)', () => {
  // Sun 29/11/2026 12:00 Montevideo = 15:00Z.
  const startedAt = new Date(Date.UTC(2026, 10, 29, 15, 0, 0))
  assert.equal(deriveRunType({ kind: 'pipeline', startedAt }, SCHEDULED), 'manual')
})

test('funnel stages are in pipeline order with correct deltas', () => {
  const stages = runFunnelStages(
    {
      feedsChecked: 2,
      rawItemsFound: 100,
      itemsAfterDateFilter: 80,
      itemsAfterKeyword: 50,
      itemsAfterStageGate: 30,
      itemsSentToAi: 18,
      opportunitiesSaved: 5,
      itemsPromoted: 1,
      itemsExpired: 4,
    },
    { duplicates: 7 }
  )
  const byKey = Object.fromEntries(stages.map((s) => [s.key, s.count]))
  assert.equal(byKey.feeds, 2)
  assert.equal(byKey.leidos, 100)
  assert.equal(byKey.anteriores, 20) // 100 - 80
  assert.equal(byKey.drop_keywords, 30) // 80 - 50
  assert.equal(byKey.drop_etapa, 20) // 50 - 30
  assert.equal(byKey.ya_conocidos, 7)
  assert.equal(byKey.cerrados, 4)
  assert.equal(byKey.promovidas, 1)
  assert.equal(byKey.a_ia, 18)
  assert.equal(byKey.guardados, 5)
  // Order sanity: feeds first, guardados last.
  assert.equal(stages[0].key, 'feeds')
  assert.equal(stages[stages.length - 1].key, 'guardados')
})

test('funnel deltas never go negative and duplicates default to 0', () => {
  const stages = runFunnelStages({
    feedsChecked: 1,
    rawItemsFound: 0,
    itemsAfterDateFilter: 0,
    itemsAfterKeyword: 0,
    itemsAfterStageGate: 0,
    itemsSentToAi: 0,
    opportunitiesSaved: 0,
    itemsPromoted: 0,
    itemsExpired: 0,
  })
  for (const stage of stages) assert.ok(stage.count >= 0)
  assert.equal(stages.find((s) => s.key === 'ya_conocidos')?.count, 0)
})

test('Ejecuciones: "· N ya cerradas (no se analizaron)" only when N > 0', () => {
  assert.equal(closedBeforeAiLabel(0), null)
  assert.equal(closedBeforeAiLabel(1), '· 1 ya cerrada (no se analizó)')
  assert.equal(closedBeforeAiLabel(7), '· 7 ya cerradas (no se analizaron)')
})
