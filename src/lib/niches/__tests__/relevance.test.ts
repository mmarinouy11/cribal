// Run with: npm test (ts-node + Node's built-in test runner).

import assert from 'node:assert/strict'
import test from 'node:test'
import { TRIAGE_SYSTEM, type TriageModelCall } from '@/lib/pipeline/triage'
import { NICHE_SYSTEM_PROMPT } from '@/lib/pipeline/niche-classifier'
import {
  assessNicheRelevance,
  demotedFitReason,
  NICHE_ADJACENCY_SYSTEM,
  NICHE_MIN_TRIAGE_SCORE,
  nicheRelevanceConfig,
  planNicheArchival,
  type FailureForRelevance,
  type NicheRelevanceCompany,
} from '../relevance'

// Companies of the 18/12 digest and of the CRIBA2.4 production dry run.
const company = (companyName: string, description: string, capabilities: string[], relevantKeywords: string[], excludedKeywords: string[] = []): NicheRelevanceCompany => ({
  companyName,
  description,
  capabilities,
  relevantKeywords,
  excludedKeywords,
})
const MALU = company('Malu panaderia', 'Panadería y confitería', ['Pan', 'Bizcochos', 'Confitería'], ['pan', 'bizcochos', 'masas', 'tortas'], ['pan rallado'])
const DOBARRO = company(
  'Dobarro y Pichel',
  'Climatización: instalación y mantenimiento de equipos de aire acondicionado y ventilación',
  ['Aire acondicionado', 'Ventilación', 'Mantenimiento HVAC'],
  ['aire acondicionado', 'climatización', 'filtros', 'ventilación']
)
const VISUAR = company('Visuar Uruguay', 'Cadena de electrodomésticos y electrónica', ['Electrodomésticos', 'Televisores', 'Audio'], ['televisor', 'heladera', 'lavarropas', 'microondas'])
const MOSCA = company('Mosca hermanos', 'Librería, papelería y tecnología', ['Papelería', 'Artículos de oficina', 'Tecnología'], ['papel', 'útiles', 'resmas', 'carpetas'])
const ARNALDO = company('Arnaldo Castro', 'Imprenta, papelería y artículos de oficina', ['Impresión', 'Papelería'], ['impresión', 'formularios', 'papel'])

let seq = 0
const failure = (category: FailureForRelevance['category'], title: string, description: string, organismo: string, items: string[] = []): FailureForRelevance => ({
  id: `f-${++seq}`,
  category,
  title,
  description,
  objectDescription: description,
  organismo,
  tenderItems: items.map((name, i) => ({ itemNumber: i + 1, name, articleCode: null, quantity: null, unit: null })),
})

// Real texts of the cases (the AFE lease is representative: its exact call was not at hand).
const HOSPEDAJE = failure('ADYACENTE', 'Llamado a interesados 12/2026 - Intendencia de Tacuarembó | Intendencia de Tacuarembó', 'Llamado a interesados a brindar servicio de hospedaje de hasta 30 estudiantes', 'Intendencia de Tacuarembó')
const CPAP = failure('ADYACENTE', 'Compra Directa 88/2026 - ASSE | Hospital de San Carlos', 'Filtros para cpap pago siif', 'Hospital de San Carlos', ['FILTRO PARA EQUIPO CPAP'])
const PAEPU = failure('ADYACENTE', 'Licitación Abreviada 31/2026 - ANEP | PAEPU', 'PAEPU - Obras en Escuela N° 117 de Colonia', 'PAEPU')
const AFE = failure('ADYACENTE', 'Venta/Arrendamiento 3/2026 - Administración de los Ferrocarriles del Estado | AFE', 'Arrendamiento de inmueble propiedad de AFE', 'Administración de los Ferrocarriles del Estado')
const NOTEBOOK = failure('ADYACENTE', 'Compra Directa 120/2026 - MIDES | MIDES', 'Adquisición de un equipo portátil Notebook', 'MIDES', ['NOTEBOOK'])
const CARTUCHO = failure('ADYACENTE', 'Compra Directa 45/2026 - INAU | INAU', 'Cartucho de cinta para impresora', 'INAU', ['CINTA PARA IMPRESORA'])
const FOTOCONDUCTOR = failure('ADYACENTE', 'Compra Directa 46/2026 - INAU | INAU', 'cilindro fotoconductor', 'INAU', ['CILINDRO FOTOCONDUCTOR'])
const INSUMOS_INFO = failure('ADYACENTE', 'Compra Directa 47/2026 - BPS | BPS', 'Insumos de informática', 'BPS')
const SPLIT = failure('NUCLEO', 'Compra Directa 5/2026 - ASSE | Policlínica', 'Mantenimiento de equipos de aire acondicionado split', 'ASSE', ['MANTENIMIENTO DE AIRE ACONDICIONADO'])
const PAN_RALLADO = failure('ADYACENTE', 'Compra Directa 12/2026 - INAU | INAU', 'Pan rallado para cocina', 'INAU')

/**
 * A scripted cheap model standing in for Haiku: the score depends on the
 * question asked (the system prompt) and on the call's line. `direct` holds the
 * production CRIBA2.4 scores (direct-bid question); `adjacency` the answers the
 * adjacency question is written to produce.
 */
function scriptedModel(direct: Record<string, number>, adjacency: Record<string, number>, systems: string[] = []): TriageModelCall {
  return async (_model, system, user) => {
    systems.push(system)
    const table = system === NICHE_ADJACENCY_SYSTEM ? adjacency : direct
    const lines = user.split('\n').filter((l) => /^\d+\. /.test(l))
    const results = lines.map((line) => {
      const i = Number(line.split('.')[0])
      const hit = Object.entries(table).find(([needle]) => line.toLowerCase().includes(needle))
      return { i, score: hit ? hit[1] : 5, reason: hit ? `guion: ${hit[0]}` : 'sin guion' }
    })
    return { text: JSON.stringify({ results }), usage: { inputTokens: 1000, outputTokens: 100, cacheWriteTokens: 0, cacheReadTokens: 0 } }
  }
}

// What the production dry run of CRIBA2.4 got with the direct-bid question.
const DIRECT = { hospedaje: 0, cpap: 1, 'obras en escuela': 3, arrendamiento: 0, notebook: 3, 'cinta para impresora': 3, fotoconductor: 2, 'insumos de informatica': 3, 'insumos de informática': 3, 'aire acondicionado': 9 }
const ADJACENCY = { hospedaje: 1, cpap: 1, 'obras en escuela': 2, arrendamiento: 0, notebook: 8, 'cinta para impresora': 8, fotoconductor: 7, 'insumos de informática': 7 }

const CONFIG = nicheRelevanceConfig({ enabled: true, model: 'claude-haiku-5-5', maxPromoted: 5, minScore: 7 }, {})

test('config: a niche needs ≥ 5, with no cap', () => {
  assert.equal(CONFIG.minScore, NICHE_MIN_TRIAGE_SCORE)
  assert.equal(CONFIG.maxPromoted, Number.POSITIVE_INFINITY)
  assert.equal(nicheRelevanceConfig(CONFIG, { NICHE_RELEVANCE_MIN_SCORE: '6' }).minScore, 6)
})

test('adjacency prompt: the question, the valid bridges and the non-bridges', () => {
  assert.ok(NICHE_ADJACENCY_SYSTEM.includes('¿Podría esta empresa sumar el objeto principal como una línea nueva con un esfuerzo razonable'))
  for (const s of ['notebooks', 'toner and cartridges', 'printing supplies', 'commercial refrigeration', 'CPAP filters', 'student lodging', 'civil or building works', 'Medical equipment', 'Leases or concessions of property, kiosks and beach stands']) {
    assert.ok(NICHE_ADJACENCY_SYSTEM.includes(s), s)
  }
  assert.ok(NICHE_ADJACENCY_SYSTEM.includes('{"results":[{"i":'))
})

test('"Tu especialidad" is judged with the direct-bid question, "Cercano" with adjacency; the model sees the real object', async () => {
  const systems: string[] = []
  const seen: string[] = []
  const model = scriptedModel(DIRECT, ADJACENCY, systems)
  const recording: TriageModelCall = async (m, s, u) => {
    seen.push(u)
    return model(m, s, u)
  }
  const { verdicts } = await assessNicheRelevance(DOBARRO, [SPLIT, CPAP], CONFIG, recording)
  assert.deepEqual(systems, [TRIAGE_SYSTEM, NICHE_ADJACENCY_SYSTEM])
  assert.equal(verdicts.get(SPLIT.id)?.kind, 'especialidad')
  assert.equal(verdicts.get(CPAP.id)?.kind, 'cercano')
  assert.ok(seen[1].includes('Filtros para cpap pago siif') && seen[1].includes('FILTRO PARA EQUIPO CPAP'))
})

test('out: lodging / Malu, CPAP filters and PAEPU school works / Dobarro, AFE property lease / non-property companies', async () => {
  const model = scriptedModel(DIRECT, ADJACENCY)
  const malu = await assessNicheRelevance(MALU, [HOSPEDAJE, AFE], CONFIG, model)
  const dobarro = await assessNicheRelevance(DOBARRO, [CPAP, PAEPU, AFE], CONFIG, model)
  const visuar = await assessNicheRelevance(VISUAR, [AFE], CONFIG, model)
  for (const [outcome, f] of [[malu, HOSPEDAJE], [malu, AFE], [dobarro, CPAP], [dobarro, PAEPU], [dobarro, AFE], [visuar, AFE]] as const) {
    const v = outcome.verdicts.get(f.id)
    assert.equal(v?.relevant, false, f.description ?? '')
    assert.equal(v?.kind, 'cercano')
  }
})

test('kept as "Cercano": notebook / Visuar, printer cartridge / Mosca and Arnaldo Castro (the direct question dropped them)', async () => {
  const model = scriptedModel(DIRECT, ADJACENCY)
  const visuar = await assessNicheRelevance(VISUAR, [NOTEBOOK], CONFIG, model)
  const mosca = await assessNicheRelevance(MOSCA, [NOTEBOOK, CARTUCHO, INSUMOS_INFO], CONFIG, model)
  const arnaldo = await assessNicheRelevance(ARNALDO, [CARTUCHO, FOTOCONDUCTOR], CONFIG, model)
  assert.deepEqual(visuar.verdicts.get(NOTEBOOK.id), { relevant: true, kind: 'cercano', score: 8, reason: 'guion: notebook' })
  for (const f of [NOTEBOOK, CARTUCHO, INSUMOS_INFO]) assert.equal(mosca.verdicts.get(f.id)?.relevant, true, f.description ?? '')
  for (const f of [CARTUCHO, FOTOCONDUCTOR]) assert.equal(arnaldo.verdicts.get(f.id)?.relevant, true, f.description ?? '')
  // Had they been asked the direct question (CRIBA2.4), they would have left.
  const asDirect = await assessNicheRelevance(ARNALDO, [{ ...CARTUCHO, category: 'NUCLEO' }], CONFIG, model)
  assert.equal(asDirect.verdicts.get(CARTUCHO.id)?.relevant, false)
})

test('a legitimate "Tu especialidad" stays: air conditioning maintenance / Dobarro', async () => {
  const { verdicts } = await assessNicheRelevance(DOBARRO, [SPLIT], CONFIG, scriptedModel(DIRECT, ADJACENCY))
  assert.deepEqual(verdicts.get(SPLIT.id), { relevant: true, kind: 'especialidad', score: 9, reason: 'guion: aire acondicionado' })
})

test('company exclusions apply before the model', async () => {
  const calls: string[] = []
  const { verdicts } = await assessNicheRelevance(MALU, [PAN_RALLADO], CONFIG, scriptedModel(DIRECT, ADJACENCY, calls))
  assert.deepEqual(verdicts.get(PAN_RALLADO.id), { relevant: false, kind: 'cercano', score: null, reason: 'exclusión de la empresa "pan rallado"' })
  assert.equal(calls.length, 0)
})

test('a model failure keeps the failures (no decision without a verdict)', async () => {
  const broken: TriageModelCall = async () => {
    throw new Error('overloaded')
  }
  const { verdicts, failedBatches } = await assessNicheRelevance(DOBARRO, [CPAP], CONFIG, broken)
  assert.equal(failedBatches, 1)
  assert.equal(verdicts.get(CPAP.id)?.relevant, true)
})

test('plan: archive a NUEVO niche left with nothing, trim a mixed one, never touch one being explored', async () => {
  const { verdicts } = await assessNicheRelevance(DOBARRO, [CPAP, PAEPU, SPLIT], CONFIG, scriptedModel(DIRECT, ADJACENCY))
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
  assert.equal(plan.archive[0].reasons[0].reason, 'cercano 1: guion: cpap')
})

test('fitReason of a demoted failure says how it was judged and keeps the previous reason', () => {
  assert.equal(
    demotedFitReason({ relevant: false, kind: 'cercano', score: 1, reason: 'insumo médico, no climatización' }, 'Podría vender filtros'),
    'Fuera de rubro (cercano 1: insumo médico, no climatización). Antes: Podría vender filtros'
  )
})

test('niche classifier prompt: a shared word is not a bridge', () => {
  assert.ok(NICHE_SYSTEM_PROMPT.includes('Una palabra en común NO es un puente'))
})
