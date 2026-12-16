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
  TRIAGE_SYSTEM,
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
  assert.deepEqual(triageConfig({}), { enabled: true, model: 'claude-haiku-5-5', maxPromoted: 5, minScore: 7 })
  assert.deepEqual(
    triageConfig({ TRIAGE_ENABLED: 'false', TRIAGE_MODEL: 'other-model', TRIAGE_MAX_PROMOTED: '3', TRIAGE_MIN_SCORE: '8' }),
    { enabled: false, model: 'other-model', maxPromoted: 3, minScore: 8 }
  )
  assert.equal(triageConfig({ TRIAGE_MAX_PROMOTED: 'x' }).maxPromoted, 5)
  assert.equal(triageConfig({ TRIAGE_MIN_SCORE: '11' }).minScore, 7)
})

test('compact line: clean object, description cut at 200, at most 5 items, no buyer header', () => {
  const t = tender('1392014', 'Compra Directa 12/2026 - INAU | Hogar Femenino', `Adquisición de Pastas Frescas ${'x'.repeat(300)}`)
  const line = triageLine(3, { tender: t, data: { itemNames: ['Ñoquis', 'Ravioles', 'Tallarines', 'Sorrentinos', 'Lasaña', 'Canelones'], articleCodes: [] } })
  assert.ok(line.startsWith('3. Adquisición de Pastas Frescas'))
  assert.ok(!line.includes('INAU') && !line.includes('Compra Directa'))
  assert.ok(line.includes('[ítems: Ñoquis · Ravioles · Tallarines · Sorrentinos · Lasaña]'))
  assert.ok(line.length < 3 + 200 + 80)
  const repeated = triageLine(1, { tender: t, data: { itemNames: ['DESARROLLO DE SOFTWARE', 'Desarrollo de software', 'MANTENIMIENTO DE SOFTWARE'], articleCodes: [] } })
  assert.ok(repeated.endsWith('[ítems: DESARROLLO DE SOFTWARE · MANTENIMIENTO DE SOFTWARE]'))
  const prompt = buildTriagePrompt(MALU, [line])
  assert.ok(prompt.includes('Keywords: pan, bizcochos, masas') && prompt.includes('Descripción: Panadería'))
})

const CONFIG = { enabled: true, model: 'claude-haiku-5-5', maxPromoted: 5, minScore: 7 }

test('parse: schema per entry; bad indexes, repeats, bad scores dropped; garbage → null', () => {
  assert.deepEqual(parseTriageResponse('{"results":[{"i":2,"score":8,"reason":"pastas frescas"}]}', 3), [
    { position: 1, score: 8, reason: 'pastas frescas' },
  ])
  assert.deepEqual(parseTriageResponse('Aquí va: {"results":[{"i":1,"score":"7","reason":"cafetería",},]} listo', 3), [
    { position: 0, score: 7, reason: 'cafetería' },
  ])
  assert.deepEqual(
    parseTriageResponse(
      '{"results":[{"i":0,"score":9},{"i":4,"score":9},{"i":3,"score":2,"reason":"c"},{"i":3,"score":9,"reason":"d"},{"i":1,"score":15},{"i":2,"reason":"sin score"}]}',
      3
    ),
    [{ position: 2, score: 2, reason: 'c' }]
  )
  assert.deepEqual(parseTriageResponse('{"results":[]}', 3), [])
  assert.equal(parseTriageResponse('no sé', 3), null)
  assert.equal(parseTriageResponse('lo siento, no puedo', 3), null)
})

const answer = (entries: { i: number; score: number; reason: string }[]) => reply(JSON.stringify({ results: entries }))

test('a "descartado" reason with score 2 does NOT promote; score 7 does', async () => {
  const call: TriageModelCall = async () =>
    answer([
      { i: 1, score: 2, reason: 'No relacionado con climatización; descartado' },
      { i: 2, score: 7, reason: 'pastas frescas, rubro alimentos elaborados' },
      { i: 3, score: 6, reason: 'posible, no claro' },
    ])
  const outcome = await runTriage(MALU, candidates(3), CONFIG, call)
  assert.deepEqual(outcome.promoted.map((v) => [v.candidate.tender.tenderId, v.score]), [['1', 7]])
  assert.deepEqual(outcome.rejected.map((v) => [v.candidate.tender.tenderId, v.score]), [['0', 2], ['2', 6]])
})

test('invalid JSON → nothing promoted, the run goes on', async () => {
  const outcome = await runTriage(MALU, candidates(3), CONFIG, async () => reply('{"results": [{"i": 1, "score": 9, "reason": "pan"'))
  // jsonrepair may recover a truncated answer; a hopeless one must not promote anything.
  const hopeless = await runTriage(MALU, candidates(3), CONFIG, async () => reply('lo siento, no puedo'))
  assert.equal(hopeless.promoted.length, 0)
  assert.equal(hopeless.failedBatches, 1)
  assert.equal(hopeless.unchecked.length, 3)
  assert.ok(outcome.promoted.length <= 1)
})

test('lines missing from the answer are not promoted (unscored)', async () => {
  const outcome = await runTriage(MALU, candidates(3), CONFIG, async () => answer([{ i: 2, score: 9, reason: 'pan' }]))
  assert.equal(outcome.promoted.length, 1)
  assert.deepEqual(outcome.unscored.map((c) => c.tender.tenderId), ['0', '2'])
})

test('batches of 50; promoted by score (best first) up to the cap, the rest over the cap', async () => {
  const calls: string[] = []
  const call: TriageModelCall = async (_model, _system, user) => {
    calls.push(user)
    const lines = user.split('\n').filter((l) => /^\d+\. /.test(l))
    // Score each line by its number: "Llamado 7" → 7 % 11.
    return answer(lines.map((line, i) => ({ i: i + 1, score: Number(line.match(/Llamado (\d+)/)?.[1] ?? 0) % 11, reason: 'r' })))
  }
  const outcome = await runTriage(MALU, candidates(120), CONFIG, call)
  assert.equal(calls.length, 3)
  assert.equal(outcome.batches, 3)
  assert.equal(outcome.promoted.length, 5)
  assert.ok(outcome.promoted.every((v) => v.score === 10))
  // n % 11 in 7..9 → 11 each, 10 → 10 times in 0..119: 43 passing, 5 promoted.
  assert.equal(outcome.promoted.length + outcome.overCap.length, 43)
  assert.ok(outcome.overCap.every((v) => v.score >= 7))
  assert.equal(outcome.rejected.length, 77)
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
    return answer([{ i: 1, score: 8, reason: 'víveres secos' }])
  }
  const outcome = await runTriage(MALU, candidates(120), CONFIG, call)
  assert.equal(outcome.failedBatches, 2)
  assert.equal(outcome.unchecked.length, 100)
  assert.equal(outcome.promoted.length, 1)
  assert.equal(outcome.promoted[0].candidate.tender.tenderId, '100')
})

test('disabled or nothing to check → no model call', async () => {
  const call: TriageModelCall = async () => {
    throw new Error('must not be called')
  }
  assert.equal((await runTriage(MALU, candidates(5), { ...CONFIG, enabled: false }, call)).batches, 0)
  assert.equal((await runTriage(MALU, [], CONFIG, call)).batches, 0)
})

test('raw_publications reasons carry the score', () => {
  assert.equal(triagePromotedReason({ score: 8, reason: 'pastas frescas' }), 'Triage: promovido (score 8) — pastas frescas')
  const kw = 'Sin keywords relevantes: revisado 21 términos'
  assert.equal(triageRejectedReason(kw, { kind: 'scored', score: 2, reason: 'no es panificado' }), 'Triage: descartado (score 2) — no es panificado')
  assert.equal(
    triageRejectedReason(kw, { kind: 'over_cap', score: 8, reason: 'masas', max: 5 }),
    'Triage: descartado (score 8) — masas · fuera del tope de 5 por corrida'
  )
  assert.equal(triageRejectedReason(kw, { kind: 'unscored' }), 'Triage: descartado (sin puntaje)')
  assert.equal(triageRejectedReason(kw, { kind: 'failed' }), `${kw} · Triage: no se pudo correr`)
})

test('the prompt asks for a score per call and carries the replay examples', () => {
  assert.ok(TRIAGE_SYSTEM.includes('"score"'))
  assert.ok(TRIAGE_SYSTEM.includes('Plataforma de aterrizaje para dron') && TRIAGE_SYSTEM.includes('Huevos frescos'))
  assert.ok(TRIAGE_SYSTEM.includes('could this company bid DIRECTLY'))
})

test('estimate before calling: batches and a cost in the right order of magnitude', () => {
  const est = estimateTriage(MALU, candidates(120), 'claude-haiku-5-5')
  assert.equal(est.batches, 3)
  assert.ok(est.usage.inputTokens > 1000 && est.usage.inputTokens < 20000)
  assert.ok(est.usage.outputTokens >= 120 * 25)
  assert.ok(est.costUsd > 0 && est.costUsd < 0.01)
})
