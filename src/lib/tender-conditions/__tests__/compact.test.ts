import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { cleanOverview, normalizeMainInput } from '../normalize'
import { CONDITIONS_INSTRUCTION, CONDITIONS_SYSTEM } from '../prompt'
import { conditionsSchema, TOOL_INPUT_SCHEMA } from '../schema'
import { storedConditions } from '../generate'
import { keyFacts, overviewOf, splitRequirements } from '../view'
import type { Requirement } from '../schema'

const fixture = () => JSON.parse(readFileSync(join(__dirname, 'fixtures', 'respuesta-modelo.json'), 'utf8')) as Record<string, unknown>

test('prompt v3: overview + particulars replace the free summary, with the duplication rules', () => {
  const props = TOOL_INPUT_SCHEMA.properties as Record<string, { description?: string }>
  assert.ok('overview' in props && 'particulars' in props)
  assert.ok(!('summaryMd' in props))
  assert.deepEqual([...TOOL_INPUT_SCHEMA.required], ['overview', 'particulars', 'quoting', 'dates', 'evaluationCriteria'])
  assert.match(props.overview.description ?? '', /PROHIBIDO incluir fechas, montos, ítems o cantidades, moneda o IVA, documentos a presentar o criterios de evaluación/)
  assert.match(props.particulars.description ?? '', /Sin tablas de ítems/)
  assert.match(CONDITIONS_SYSTEM, /Cada dato vive en UN solo lugar/)
  assert.match(CONDITIONS_SYSTEM, /nunca tablas de ítems/)
  assert.match(CONDITIONS_INSTRUCTION, /overview/)
})

test('overview: lines with dd/mm/aaaa dates and item tables are dropped', () => {
  // CM 7/2026 and CD 126/2026 summaries repeated the opening date and the item table.
  const raw = `Convenio marco para la compra de **estufas eléctricas** y artículos de climatización para organismos públicos. Apertura 21/12/2026 a las 11:00.
| Ítem | Descripción | Cantidad |
|---|---|---|
| 1 | Estufa eléctrica | 40 |
Se adjudica por ítem a uno o varios proveedores.`
  const { overview, dropped } = cleanOverview(raw)
  assert.equal(
    overview,
    'Convenio marco para la compra de **estufas eléctricas** y artículos de climatización para organismos públicos. Se adjudica por ítem a uno o varios proveedores.'
  )
  assert.equal(dropped, 4)
  const r = normalizeMainInput({ ...fixture(), summaryMd: undefined, overview: raw, particulars: [] })
  assert.equal(r.ok, true)
  if (r.ok) {
    assert.doesNotMatch(r.data.overview, /\d{2}\/\d{2}\/\d{4}|\|/)
    assert.ok(r.warnings.some((w) => w.startsWith('overview: 4 línea(s)')))
  }
  // Nothing left → the repair turn asks for it again.
  assert.equal(normalizeMainInput({ ...fixture(), overview: 'Apertura 21/12/2026.' }).ok, false)
})

test('particulars are kept with their citations; v2 rows still show their summary', () => {
  const r = normalizeMainInput({
    ...fixture(),
    overview: 'Compra de aire acondicionado con instalación.',
    particulars: [
      { title: 'Lugares de instalación', detail: 'Unidad Base y Destacamento Maldonado', citation: { document: 'pliego.pdf', page: 2, quote: 'Destacamento Maldonado' } },
      { title: '', detail: 'sin título', citation: { document: 'pliego.pdf', page: 1, quote: 'x' } },
    ],
  })
  assert.ok(r.ok)
  if (r.ok) assert.deepEqual(r.data.particulars.map((p) => p.title), ['Lugares de instalación'])
  assert.deepEqual(overviewOf({ summaryMd: 'Resumen viejo **v2**' }), { text: 'Resumen viejo **v2**', legacyMarkdown: true })
  assert.deepEqual(overviewOf({ overview: 'Nuevo', summaryMd: 'Viejo' }), { text: 'Nuevo', legacyMarkdown: false })
})

const req = (key: string, exclusionary: boolean, mandatory: boolean): Requirement => ({
  key,
  category: 'OTRO',
  title: key,
  detail: null,
  mandatory,
  exclusionary,
  dueAt: null,
  citation: { document: 'p', page: 1, quote: 'q' },
})

test('requirements: excluyentes and obligatorios visible, condicionales and opcionales folded', () => {
  const { visible, folded } = splitRequirements([
    req('opcional', false, false),
    req('obligatorio', false, true),
    req('condicional', true, false),
    req('excluyente', true, true),
  ])
  assert.deepEqual(visible.map((r) => r.key), ['excluyente', 'obligatorio'])
  assert.deepEqual(folded.map((r) => r.key), ['condicional', 'opcional'])
})

test('Datos clave: ARCE opening first, unverified values flagged in place, each datum once', () => {
  const data = conditionsSchema.parse(fixture())
  // CD 126/2026: the model invented 19/12/2025 11:00 for the opening and 18/12/2025 for the visit.
  data.dates.opening = { value: '2025-12-19T11:00', citation: { document: 'pliego.pdf', page: 1, quote: 'Apertura electrónica' } }
  data.dates.siteVisit = { value: '2025-12-18', citation: { document: 'pliego.pdf', page: 1, quote: 'Visitas en Unidad Base de lunes a viernes de 8 a 13' } }
  data.quoting.vatBasis = { value: 'CON_IVA', citation: { document: 'pliego.pdf', page: 1, quote: 'con IMPUESTOS INCLUIDOS' } }
  const { stored } = storedConditions(data, [{ name: 'pliego.pdf', url: 'u', text: 'x', pages: null }])
  const facts = keyFacts(stored, '2026-12-19T11:00')
  assert.deepEqual(
    facts.map((f) => f.key),
    ['opening', 'questions', 'visit', 'currency', 'partial', 'validity', 'delivery']
  )
  const opening = facts[0]
  assert.equal(opening.value, '19/12/2026 11:00')
  assert.equal(opening.note, 'el pliego indica 19/12/2025 11:00')
  assert.equal(opening.citation, null)
  const visit = facts.find((f) => f.key === 'visit')
  assert.equal(visit?.unverified, true)
  assert.equal(facts.find((f) => f.key === 'currency')?.value, 'Pesos uruguayos · Precios con IVA incluido')
  assert.equal(new Set(facts.map((f) => f.label)).size, facts.length)
})
