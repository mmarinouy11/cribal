// Run with: npm test (ts-node + Node's built-in test runner).

import assert from 'node:assert/strict'
import test from 'node:test'
import {
  buildTriagePrompt,
  parseTriageResponse,
  runTriage,
  triageConfig,
  triageLine,
  triagePromotedReason,
  triageRejectedReason,
  estimateTriage,
  type TriageCandidate,
  type TriageModelCall,
} from '../triage'
import type { NormalizedTender } from '../normalizer'

const U = (inputTokens: number, outputTokens: number) => ({ inputTokens, outputTokens, cacheWriteTokens: 0, cacheReadTokens: 0 })
const reply = (text: string) => ({ text, usage: U(1000, 100) })

function tender(id: string, title: string, description = ''): NormalizedTender {
  return {
    tenderId: id,
    opportunityId: `arce|${id}`,
    title,
    description,
    url: `https://www.comprasestatales.gub.uy/consultas/detalle/id/${id}`,
    publicationDate: null,
    organismo: '',
    tenderType: 'Compra Directa',
    source: 'ARCE',
  }
}

const MALU = {
  companyName: 'Malu panadería',
  description: 'Panadería y confitería artesanal',
  capabilities: ['Panificados', 'Confitería'],
  relevantKeywords: ['pan', 'bizcochos', 'masas'],
}

const candidates = (n: number): TriageCandidate[] =>
  Array.from({ length: n }, (_, i) => ({ tender: tender(String(i), `Llamado ${i}`) }))

test('config: defaults and env overrides', () => {
  assert.deepEqual(triageConfig({}), { enabled: true, model: 'claude-haiku-5-5', maxPromoted: 15 })
  assert.deepEqual(triageConfig({ TRIAGE_ENABLED: 'false', TRIAGE_MODEL: 'other-model', TRIAGE_MAX_PROMOTED: '3' }), {
    enabled: false,
    model: 'other-model',
    maxPromoted: 3,
  })
  assert.equal(triageConfig({ TRIAGE_MAX_PROMOTED: 'x' }).maxPromoted, 15)
})

test('compact line: clean object, description cut at 200, at most 5 items, no buyer header', () => {
  const t = tender('1392014', 'Compra Directa 12/2026 - INAU | Hogar Femenino', `Adquisición de Pastas Frescas ${'x'.repeat(300)}`)
  const line = triageLine(3, { tender: t, data: { itemNames: ['Ñoquis', 'Ravioles', 'Tallarines', 'Sorrentinos', 'Lasaña', 'Canelones'], articleCodes: [] } })
  assert.ok(line.startsWith('3. Adquisición de Pastas Frescas'))
  assert.ok(!line.includes('INAU') && !line.includes('Compra Directa'))
  assert.ok(line.includes('[ítems: Ñoquis · Ravioles · Tallarines · Sorrentinos · Lasaña]'))
  assert.ok(line.length < 3 + 200 + 80)
  const prompt = buildTriagePrompt(MALU, [line])
  assert.ok(prompt.includes('Keywords: pan, bizcochos, masas') && prompt.includes('Descripción: Panadería'))
})

test('parse: valid, wrapped in prose, repaired; bad indexes and repeats dropped; garbage → null', () => {
  assert.deepEqual(parseTriageResponse('{"matches":[{"index":2,"reason":"pastas frescas"}]}', 3), [{ position: 1, reason: 'pastas frescas' }])
  assert.deepEqual(parseTriageResponse('Aquí va: {"matches":[{"index":1,"reason":"cafetería",},]} listo', 3), [{ position: 0, reason: 'cafetería' }])
  assert.deepEqual(
    parseTriageResponse('{"matches":[{"index":0,"reason":"a"},{"index":4,"reason":"b"},{"index":3,"reason":"c"},{"index":3,"reason":"d"}]}', 3),
    [{ position: 2, reason: 'c' }]
  )
  assert.deepEqual(parseTriageResponse('{"matches":[]}', 3), [])
  assert.equal(parseTriageResponse('no sé', 3), null)
})

test('batches of 50, promoted in the model order up to the cap, the rest over the cap', async () => {
  const calls: string[] = []
  const call: TriageModelCall = async (_model, _system, user) => {
    calls.push(user)
    const lines = user.split('\n').filter((l) => /^\d+\. /.test(l))
    // Flag every line of every batch.
    return reply(JSON.stringify({ matches: lines.map((_, i) => ({ index: i + 1, reason: 'posible' })) }))
  }
  const outcome = await runTriage(MALU, candidates(120), { enabled: true, model: 'claude-haiku-5-5', maxPromoted: 15 }, call)
  assert.equal(calls.length, 3)
  assert.equal(outcome.batches, 3)
  assert.equal(outcome.promoted.length, 15)
  assert.equal(outcome.overCap.length, 105)
  assert.equal(outcome.promoted[0].candidate.tender.tenderId, '0')
  // 3 calls × (1000 in, 100 out) on claude-haiku-5-5 at $0.10 / $0.50 per MTok.
  assert.deepEqual(outcome.usage, U(3000, 300))
  assert.equal(outcome.costUsd.toFixed(6), '0.000450')
})

test('a failing batch (API error or bad JSON) is skipped, the run goes on', async () => {
  let n = 0
  const call: TriageModelCall = async () => {
    n++
    if (n === 1) throw Object.assign(new Error('overloaded'), { status: 529 })
    if (n === 2) return reply('not json at all')
    return reply('{"matches":[{"index":1,"reason":"víveres secos"}]}')
  }
  const outcome = await runTriage(MALU, candidates(120), { enabled: true, model: 'm', maxPromoted: 15 }, call)
  assert.equal(outcome.failedBatches, 2)
  assert.equal(outcome.unchecked.length, 100)
  assert.equal(outcome.promoted.length, 1)
  assert.equal(outcome.promoted[0].candidate.tender.tenderId, '100')
})

test('disabled or nothing to check → no model call', async () => {
  const call: TriageModelCall = async () => {
    throw new Error('must not be called')
  }
  assert.equal((await runTriage(MALU, candidates(5), { enabled: false, model: 'm', maxPromoted: 15 }, call)).batches, 0)
  assert.equal((await runTriage(MALU, [], { enabled: true, model: 'm', maxPromoted: 15 }, call)).batches, 0)
})

test('raw_publications reasons', () => {
  assert.equal(triagePromotedReason('pastas frescas'), 'Triage: promovido — pastas frescas')
  const kw = 'Sin keywords relevantes: revisado 21 términos'
  assert.equal(triageRejectedReason(kw, 'descartado', 15), 'Triage: descartado')
  assert.equal(triageRejectedReason(kw, 'fuera_del_tope', 15), 'Triage: descartado — fuera del tope de 15 por corrida')
  assert.equal(triageRejectedReason(kw, 'sin_triage', 15), `${kw} · Triage: no se pudo correr`)
})

test('estimate before calling: batches and a cost in the right order of magnitude', () => {
  const est = estimateTriage(MALU, candidates(120), 'claude-haiku-5-5')
  assert.equal(est.batches, 3)
  assert.ok(est.usage.inputTokens > 1000 && est.usage.inputTokens < 20000)
  assert.ok(est.costUsd > 0 && est.costUsd < 0.01)
})
