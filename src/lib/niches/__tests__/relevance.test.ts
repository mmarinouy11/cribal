// Run with: npm test (ts-node + Node's built-in test runner).

import assert from 'node:assert/strict'
import test from 'node:test'
import type { TriageModelCall } from '@/lib/pipeline/triage'
import { NICHE_SYSTEM_PROMPT } from '@/lib/pipeline/niche-classifier'
import {
  assessNicheRelevance,
  demotedFitReason,
  NICHE_MIN_TRIAGE_SCORE,
  nicheRelevanceConfig,
  planNicheArchival,
  type FailureForRelevance,
  type NicheRelevanceCompany,
} from '../relevance'

// The two companies of the 18/12 digest and their bad "Cercano" niches.
const MALU: NicheRelevanceCompany = {
  companyName: 'Malu panaderia',
  description: 'Panadería y confitería',
  capabilities: ['Pan', 'Bizcochos', 'Confitería'],
  relevantKeywords: ['pan', 'bizcochos', 'masas', 'tortas'],
  excludedKeywords: ['pan rallado'],
}
const DOBARRO: NicheRelevanceCompany = {
  companyName: 'Dobarro y Pichel',
  description: 'Climatización: instalación y mantenimiento de equipos de aire acondicionado y ventilación',
  capabilities: ['Aire acondicionado', 'Ventilación', 'Mantenimiento HVAC'],
  relevantKeywords: ['aire acondicionado', 'climatización', 'filtros', 'ventilación'],
  excludedKeywords: [],
}

const failure = (id: string, title: string, description: string, organismo: string, items: string[] = []): FailureForRelevance => ({
  id,
  title,
  description,
  objectDescription: description,
  organismo,
  tenderItems: items.map((name, i) => ({ itemNumber: i + 1, name, articleCode: null, quantity: null, unit: null })),
})

const HOSPEDAJE = failure(
  'bb743a6b-3626-4218-8e32-93e3b4f3eb5c',
  'Llamado a interesados 12/2026 - Intendencia de Tacuarembó | Intendencia de Tacuarembó',
  'Llamado a interesados a brindar servicio de hospedaje de hasta 30 estudiantes',
  'Intendencia de Tacuarembó'
)
const CPAP = failure(
  '18812072-2d6e-43ed-a6ed-10195e62b0b4',
  'Compra Directa 88/2026 - ASSE | Hospital de San Carlos',
  'Filtros para cpap pago siif',
  'Hospital de San Carlos',
  ['FILTRO PARA EQUIPO CPAP']
)
const PAEPU = failure(
  '98c972ad-c83b-47c3-8cde-3652050dce5a',
  'Licitación Abreviada 31/2026 - ANEP | PAEPU',
  'PAEPU - Obras en Escuela N° 117 de Colonia',
  'PAEPU'
)
const PAN_PORTENO = failure('pan-1', 'Compra Directa 376/2026 - ASSE | CEREMOS', 'Adquisición de pan porteño', 'ASSE', ['PAN PORTEÑO'])
const PAN_RALLADO = failure('pan-2', 'Compra Directa 12/2026 - INAU | INAU', 'Pan rallado para cocina', 'INAU')
const SPLIT = failure('hvac-1', 'Compra Directa 5/2026 - ASSE | Policlínica', 'Mantenimiento de equipos de aire acondicionado split', 'ASSE', [
  'MANTENIMIENTO DE AIRE ACONDICIONADO',
])

// A scripted triage model standing in for Haiku: it scores by what the line
// it receives is about (the real model gets the same prompt and lines).
function scriptedModel(scores: Record<string, number>, seen: string[] = []): TriageModelCall {
  return async (_model, _system, user) => {
    seen.push(user)
    const lines = user.split('\n').filter((l) => /^\d+\. /.test(l))
    const results = lines.map((line) => {
      const i = Number(line.split('.')[0])
      const hit = Object.entries(scores).find(([needle]) => line.toLowerCase().includes(needle))
      return { i, score: hit ? hit[1] : 5, reason: hit ? `guion: ${hit[0]}` : 'sin guion' }
    })
    return { text: JSON.stringify({ results }), usage: { inputTokens: 1000, outputTokens: 100, cacheWriteTokens: 0, cacheReadTokens: 0 } }
  }
}

const CONFIG = nicheRelevanceConfig({ enabled: true, model: 'claude-haiku-5-5', maxPromoted: 5, minScore: 7 }, {})

test('config: a niche needs triage ≥ 5 (not the 7 that promotes to the AI), with no cap', () => {
  assert.equal(CONFIG.minScore, NICHE_MIN_TRIAGE_SCORE)
  assert.equal(CONFIG.maxPromoted, Number.POSITIVE_INFINITY)
  assert.equal(nicheRelevanceConfig(CONFIG, { NICHE_RELEVANCE_MIN_SCORE: '6' }).minScore, 6)
})

test('the triage sees the real object of each failure (not only the generic title)', async () => {
  const seen: string[] = []
  await assessNicheRelevance(DOBARRO, [CPAP, PAEPU], CONFIG, scriptedModel({}, seen))
  assert.ok(seen[0].includes('Filtros para cpap pago siif'))
  assert.ok(seen[0].includes('FILTRO PARA EQUIPO CPAP'))
  assert.ok(seen[0].includes('Obras en Escuela N° 117'))
  assert.ok(seen[0].includes('Keywords: aire acondicionado, climatización, filtros, ventilación'))
})

test('Malu: student lodging leaves, bread stays; "pan rallado" leaves by the company exclusion', async () => {
  const model = scriptedModel({ hospedaje: 0, 'pan porteño': 9 })
  const { verdicts } = await assessNicheRelevance(MALU, [HOSPEDAJE, PAN_PORTENO, PAN_RALLADO], CONFIG, model)
  assert.equal(verdicts.get(HOSPEDAJE.id)?.relevant, false)
  assert.equal(verdicts.get(PAN_PORTENO.id)?.relevant, true)
  assert.deepEqual(verdicts.get(PAN_RALLADO.id), { relevant: false, score: null, reason: 'exclusión de la empresa "pan rallado"' })
})

test('Dobarro: CPAP filters and school works leave even though "filtros" is a keyword; HVAC maintenance stays', async () => {
  const model = scriptedModel({ cpap: 1, 'obras en escuela': 3, 'aire acondicionado': 9 })
  const { verdicts } = await assessNicheRelevance(DOBARRO, [CPAP, PAEPU, SPLIT], CONFIG, model)
  assert.equal(verdicts.get(CPAP.id)?.relevant, false)
  assert.equal(verdicts.get(PAEPU.id)?.relevant, false)
  assert.equal(verdicts.get(SPLIT.id)?.relevant, true)
})

test('a triage failure keeps the failures (no decision without a verdict)', async () => {
  const broken: TriageModelCall = async () => {
    throw new Error('overloaded')
  }
  const { verdicts, failedBatches } = await assessNicheRelevance(DOBARRO, [CPAP], CONFIG, broken)
  assert.equal(failedBatches, 1)
  assert.equal(verdicts.get(CPAP.id)?.relevant, true)
})

test('plan: archive a NUEVO niche left with nothing, trim a mixed one, never touch one being explored', async () => {
  const model = scriptedModel({ cpap: 1, 'obras en escuela': 3, 'aire acondicionado': 9 })
  const { verdicts } = await assessNicheRelevance(DOBARRO, [CPAP, PAEPU, SPLIT], CONFIG, model)
  const plan = planNicheArchival(
    [
      { id: 'n-cpap', label: 'Filtros para cpap pago siif · Hospital de San Carlos', status: 'NUEVO', failureIds: [CPAP.id] },
      { id: 'n-mixed', label: 'Mantenimiento · ASSE', status: 'NUEVO', failureIds: [SPLIT.id, PAEPU.id] },
      { id: 'n-explore', label: 'Obras · PAEPU', status: 'EXPLORANDO', failureIds: [PAEPU.id] },
      { id: 'n-hvac', label: 'Aire acondicionado · ASSE', status: 'NUEVO', failureIds: [SPLIT.id] },
    ],
    verdicts
  )
  assert.deepEqual(plan.archive.map((e) => e.niche.id), ['n-cpap'])
  assert.deepEqual(plan.trimmed.map((e) => e.niche.id), ['n-mixed'])
  assert.deepEqual(plan.exploring.map((e) => e.niche.id), ['n-explore'])
  assert.deepEqual(plan.demotedFailureIds, [CPAP.id, PAEPU.id])
  assert.equal(plan.archive[0].reasons[0].reason, 'triage 1: guion: cpap')
})

test('fitReason of a demoted failure keeps the previous reason', () => {
  assert.equal(
    demotedFitReason({ relevant: false, score: 1, reason: 'insumo médico, no climatización' }, 'Podría vender filtros'),
    'Fuera de rubro (triage 1: insumo médico, no climatización). Antes: Podría vender filtros'
  )
})

test('niche classifier prompt: a shared word is not a bridge', () => {
  assert.ok(NICHE_SYSTEM_PROMPT.includes('Una palabra en común NO es un puente'))
})
