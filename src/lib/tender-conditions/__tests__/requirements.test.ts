import assert from 'node:assert/strict'
import test from 'node:test'
import {
  deriveHandling,
  effectiveDueAt,
  reconcileOpening,
  requirementBadge,
  requirementHandling,
  wallIsoOf,
} from '../requirements'
import { tokensText } from '../generate'
import { normalizeRequirementsInput } from '../normalize'
import type { Requirement } from '../schema'

const req = (over: Partial<Requirement>): Requirement => ({
  key: 'x',
  category: 'OTRO',
  title: 'Requisito',
  detail: null,
  mandatory: true,
  exclusionary: false,
  dueAt: null,
  citation: { document: 'pliego.pdf', page: 1, quote: 'cita' },
  ...over,
})

test('handling of v2 rows by category; the offer itself is IN_PROPOSAL', () => {
  assert.equal(deriveHandling(req({ category: 'VISITA', title: 'Visita al lugar' })), 'EXTERNAL')
  assert.equal(deriveHandling(req({ category: 'GARANTIA', title: 'Garantía de mantenimiento' })), 'EXTERNAL')
  assert.equal(deriveHandling(req({ category: 'ADMINISTRATIVO', title: 'Inscripción en RUPE' })), 'EXTERNAL')
  assert.equal(deriveHandling(req({ category: 'MUESTRA', title: 'Muestras' })), 'EXTERNAL')
  // CD 126/2026: instalación con todos los insumos; Norma Técnica 2/2019.
  assert.equal(deriveHandling(req({ category: 'TECNICO', title: 'Instalación con todos los insumos' })), 'IN_PROPOSAL')
  assert.equal(deriveHandling(req({ category: 'NORMA', title: 'Norma Técnica 2/2019' })), 'IN_PROPOSAL')
  // CD 126: "oferta PDF membretada y firmada" is the offer; a certificate is not.
  assert.equal(deriveHandling(req({ category: 'DOCUMENTO', title: 'Oferta en PDF membretada y firmada' })), 'IN_PROPOSAL')
  assert.equal(deriveHandling(req({ category: 'DOCUMENTO', title: 'Certificado de BPS vigente' })), 'EXTERNAL')
  assert.equal(deriveHandling(req({ category: 'DOCUMENTO', title: 'Folleto técnico de los equipos' })), 'EXTERNAL')
  assert.equal(requirementHandling(req({ category: 'VISITA', handling: 'DATA' })), 'DATA') // the model's wins
})

test('the model\'s handling is kept; an unknown value is dropped, not the requirement', () => {
  const r = normalizeRequirementsInput({ requirements: [{ ...req({ category: 'TECNICO' }), handling: 'OTRA_COSA' }] })
  assert.equal(r.requirements.length, 1)
  assert.equal(r.requirements[0].handling, undefined)
  assert.equal(requirementHandling(r.requirements[0]), 'IN_PROPOSAL')
})

test('badges: exclusionary + optional is Condicional, never Excluyente + Opcional', () => {
  assert.equal(requirementBadge({ exclusionary: true, mandatory: true }), 'EXCLUYENTE')
  assert.equal(requirementBadge({ exclusionary: true, mandatory: false }), 'CONDICIONAL')
  assert.equal(requirementBadge({ exclusionary: false, mandatory: true }), 'OBLIGATORIO')
  assert.equal(requirementBadge({ exclusionary: false, mandatory: false }), 'OPCIONAL')
})

test('opening: ARCE is the source of truth; the pliego value is a note when it differs', () => {
  // CD 126/2026: the model said 19/12/2025 11:00 (not in its quote); ARCE says 19/12/2026 11:00.
  const arce = wallIsoOf(new Date(Date.UTC(2026, 11, 19, 11, 0)))
  assert.equal(arce, '2026-12-19T11:00')
  assert.deepEqual(reconcileOpening(arce, { value: '2025-12-19T11:00' }), {
    value: '2026-12-19T11:00',
    source: 'ARCE',
    pliegoValue: '2025-12-19T11:00',
  })
  assert.deepEqual(reconcileOpening(arce, { value: '2026-12-19T10:00' })?.pliegoValue, '2026-12-19T10:00') // other time
  assert.equal(reconcileOpening(arce, { value: '2026-12-19T11:00' })?.pliegoValue, null)
  assert.equal(reconcileOpening(arce, { value: '2026-12-19' })?.pliegoValue, null) // no time in the pliego: same day
  assert.deepEqual(reconcileOpening(null, { value: '2026-12-21T11:00' }), { value: '2026-12-21T11:00', source: 'PLIEGO', pliegoValue: null })
  assert.equal(reconcileOpening(null, null), null)
})

test('requirement deadlines that are the opening use ARCE\'s date (CM 7/2026: 7 documents due at the opening)', () => {
  const opening = reconcileOpening('2026-12-21T14:00', { value: '2026-12-21T11:00' })
  assert.equal(effectiveDueAt('2026-12-21T11:00', '2026-12-21T11:00', opening), '2026-12-21T14:00')
  assert.equal(effectiveDueAt('2026-12-21', '2026-12-21T11:00', opening), '2026-12-21T14:00')
  assert.equal(effectiveDueAt('2026-12-15T10:00', '2026-12-21T11:00', opening), '2026-12-15T10:00') // a visit stays
  assert.equal(effectiveDueAt(null, '2026-12-21T11:00', opening), null)
  assert.equal(effectiveDueAt('2026-12-21T11:00', '2026-12-21T11:00', reconcileOpening(null, { value: '2026-12-21T11:00' })), '2026-12-21T11:00')
})

test('one token figure for the log and the backfill, cache parts apart', () => {
  assert.equal(
    tokensText({ inputTokens: 13665, outputTokens: 3055, cacheWriteTokens: 9000, cacheReadTokens: 4000 }),
    '13665+3055 tokens (665 sin caché, 9000 escritos en caché, 4000 leídos de caché) ≈ USD 0,08'
  )
  assert.equal(tokensText({ inputTokens: 100, outputTokens: 10, cacheWriteTokens: 0, cacheReadTokens: 0 }), '100+10 tokens (todo sin caché) ≈ USD 0,00')
})
