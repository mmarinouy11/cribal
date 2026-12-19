import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { conditionsSchema } from '../schema'
import { storedConditions } from '../generate'
import { keyDataFacts, PENDING_TEXT, type ArceKeyData } from '../view'
import { pendingDataRequests } from '@/lib/compliance/checklist'

const fixture = () => JSON.parse(readFileSync(join(__dirname, 'fixtures', 'respuesta-modelo.json'), 'utf8')) as Record<string, unknown>

const ARCE: ArceKeyData = {
  publicationDate: '05/12/2026',
  clarifications: '2026-12-16T12:00',
  prorrogas: '2026-12-14T12:00',
  closing: '2026-12-19T11:00',
  opening: '2026-12-19T11:00',
  electronic: true,
  contactName: 'Compras Policía Caminera',
  contactEmail: 'compras@caminera.gub.uy',
  contactPhone: '2900 0000',
  pliegoUrl: 'https://www.comprasestatales.gub.uy/Pliegos/pliego_1390749.pdf',
}

test('Datos clave (CD 126): every date first (ARCE wins), then one line per datum, unverified values flagged', () => {
  const data = conditionsSchema.parse(fixture())
  data.dates.siteVisit = { value: '2025-12-18', citation: { document: 'pliego.pdf', page: 1, quote: 'Visitas en Unidad Base de lunes a viernes de 8 a 13' } }
  data.dates.questionsDeadline = { value: '2026-12-15T12:00', citation: { document: 'pliego.pdf', page: 1, quote: 'consultas hasta el 15/12/2026 a las 12:00' } }
  data.quoting.vatBasis = { value: 'CON_IVA', citation: { document: 'pliego.pdf', page: 1, quote: 'con IMPUESTOS INCLUIDOS' } }
  const { stored } = storedConditions(data, [{ name: 'pliego.pdf', url: 'u', text: 'x', pages: null }])
  const facts = keyDataFacts(ARCE, stored)
  assert.deepEqual(
    facts.map((f) => f.key),
    ['publication', 'questions', 'prorrogas', 'visit', 'closing', 'opening', 'currency', 'partial', 'validity', 'delivery', 'electronic', 'contact', 'pliego']
  )
  assert.ok(!facts.some((f) => f.key === 'source')) // no "Fuente: ARCE"
  assert.equal(facts.find((f) => f.key === 'closing')?.label, 'Cierre (recepción de ofertas)')
  assert.equal(facts.find((f) => f.key === 'opening')?.value, '19/12/2026 11:00')
  assert.equal(facts.find((f) => f.key === 'contact')?.href, 'mailto:compras@caminera.gub.uy')
  const questions = facts.find((f) => f.key === 'questions')
  assert.equal(questions?.value, '16/12/2026 12:00') // ARCE wins
  assert.equal(questions?.note, 'el pliego indica 15/12/2026 12:00')
  // AJUSTES1: a visit whose citation has no date is its schedule, never a struck date.
  assert.equal(facts.find((f) => f.key === 'visit')?.unverified, false)
  assert.equal(facts.find((f) => f.key === 'visit')?.value, 'Visitas en Unidad Base de lunes a viernes de 8 a 13')
  assert.equal(facts.find((f) => f.key === 'currency')?.value, 'Pesos uruguayos · Precios con IVA incluido')
  assert.equal(facts.find((f) => f.key === 'pliego')?.href, ARCE.pliegoUrl)
  assert.equal(new Set(facts.map((f) => f.label)).size, facts.length)
})

test('Datos clave while the conditions are generated: ARCE data, and the pliego fields say so', () => {
  const facts = keyDataFacts({ ...ARCE, clarifications: null }, null, true)
  const pending = facts.filter((f) => f.pending).map((f) => f.key)
  assert.deepEqual(pending, ['questions', 'visit', 'currency', 'partial', 'validity'])
  assert.ok(facts.filter((f) => f.pending).every((f) => f.value === PENDING_TEXT))
  // Without ARCE's dates the pliego's fill them (the questions deadline, the opening).
  const data = conditionsSchema.parse(fixture())
  data.dates.questionsDeadline = { value: '2026-12-15T12:00', citation: { document: 'pliego.pdf', page: 1, quote: 'consultas hasta el 15/12/2026 a las 12:00' } }
  const { stored } = storedConditions(data, [{ name: 'pliego.pdf', url: 'u', text: 'consultas hasta el 15/12/2026 a las 12:00', pages: null }])
  const filled = keyDataFacts({ ...ARCE, clarifications: null }, stored).find((f) => f.key === 'questions')
  assert.equal(filled?.value, '15/12/2026 12:00')
  assert.equal(filled?.note, null)
  assert.ok(filled?.citation)
  // No conditions and nothing being generated: only ARCE's.
  assert.ok(!keyDataFacts(ARCE, null, false).some((f) => f.pending))
})

test('data requests of the pliego: one list — no request already named by a marker, none covered', () => {
  const requests = [
    { key: 'cuenta', title: 'Número de cuenta bancaria', status: 'NO_PROPOSAL' as const },
    { key: 'rut', title: 'RUT de la empresa', status: 'NO_PROPOSAL' as const },
    { key: 'telefono', title: 'Teléfono de contacto', status: 'COVERED' as const },
  ]
  assert.deepEqual(
    pendingDataRequests(requests, ['número de cuenta bancaria', 'plazo de entrega']).map((r) => r.key),
    ['rut']
  )
})
