import assert from 'node:assert/strict'
import test from 'node:test'
import type { Particular, Requirement } from '../schema'
import { isQuotingRequirement } from '../requirements'
import { dedupeParticulars } from '../dedupe'
import { keyDataFacts, type ArceKeyData } from '../view'
import { storedConditions } from '../generate'
import { buildChecklist, QUOTING_ROW_KEY } from '@/lib/compliance/checklist'

const cite = (quote: string) => ({ document: 'pliego_1390749.pdf', page: 1, quote })
const req = (over: Partial<Requirement> & Pick<Requirement, 'key' | 'title' | 'category'>): Requirement => ({
  detail: null,
  mandatory: true,
  exclusionary: false,
  dueAt: null,
  citation: cite('cita'),
  ...over,
})

// CD 126/2026 (1390749) as extracted with schema v3.
const INSUMOS = req({
  key: 'incluir-insumos-instalacion',
  title: 'Incluir todos los insumos y materiales requeridos para la instalación',
  category: 'TECNICO',
  citation: cite('incluyendo todos los insumos y materiales requeridos para la instalación'),
  handling: 'IN_PROPOSAL',
})
const MONEDA = req({
  key: 'cotizar-moneda-nacional-con-impuestos',
  title: 'Cotizar en moneda nacional (pesos uruguayos) con impuestos incluidos',
  category: 'OTRO',
  citation: cite('Las cotizaciones se harán en MONEDA NACIONAL, e indicarán el PRECIO UNITARIO del artículo ofertado, con IMPUESTOS INCLUIDOS'),
  handling: 'IN_PROPOSAL',
})
const RUPE = req({ key: 'rupe', title: 'Inscripción en RUPE en estado ACTIVO', category: 'ADMINISTRATIVO', exclusionary: true, handling: 'EXTERNAL' })
const ALCANCE: Particular = {
  title: 'Alcance de la instalación',
  detail: 'Los equipos se entregan instalados, con todos los insumos y materiales.',
  citation: cite('Los equipos se entregarán instalados, incluyendo todos los insumos y materiales requeridos para la instalación.'),
}

test('quoting requirements: the model\'s category wins; keywords only for rows without one (OTRO)', () => {
  assert.equal(isQuotingRequirement(MONEDA), true) // the real CD 126 title
  assert.equal(isQuotingRequirement({ ...MONEDA, category: 'COTIZACION', title: 'Forma de cotizar' }), true)
  assert.equal(isQuotingRequirement(req({ key: 'a', title: 'Indicar precio unitario y precio total por ítem', category: 'OTRO' })), true)
  assert.equal(isQuotingRequirement(req({ key: 'b', title: 'Cotizar todos los ítems del llamado', category: 'OTRO' })), true)
  // A DOCUMENTO / ADMINISTRATIVO / TECNICO row stays what the model said.
  assert.equal(isQuotingRequirement(req({ key: 'c', title: 'Precios sin IVA', category: 'DOCUMENTO' })), false)
  // 1390749: attaching the signed offer is a document, even when its detail speaks of prices.
  const pdf = req({
    key: 'oferta-pdf',
    title: 'Adjuntar oferta en formato PDF, hoja membretada y firmada',
    category: 'DOCUMENTO',
    detail: 'La oferta con precio unitario, en moneda nacional, con impuestos incluidos.',
  })
  assert.equal(isQuotingRequirement(pdf), false)
  assert.equal(isQuotingRequirement({ ...pdf, category: 'OTRO' }), false)
  assert.equal(isQuotingRequirement(INSUMOS), false)
  assert.equal(isQuotingRequirement(RUPE), false)
  assert.equal(isQuotingRequirement(req({ key: 'd', title: 'Garantía de mantenimiento de oferta del 5 % del monto', category: 'GARANTIA' })), false)
  assert.equal(isQuotingRequirement(req({ key: 'e', title: 'Certificado de BPS vigente', category: 'DOCUMENTO' })), false)
})

test('CD 126: the particular "Alcance de la instalación" repeats the requirement on the materials and is dropped', () => {
  const zones: Particular = { title: 'Lugares de instalación', detail: 'Unidad Base y Destacamento Maldonado', citation: cite('Destacamento Maldonado') }
  const { kept, dropped } = dedupeParticulars([ALCANCE, zones], [INSUMOS, RUPE, MONEDA])
  assert.deepEqual(kept.map((p) => p.title), ['Lugares de instalación'])
  assert.equal(dropped[0].requirement.key, 'incluir-insumos-instalacion')
  // Also when stored (the extraction drops it).
  const data = {
    overview: 'x',
    particulars: [ALCANCE, zones],
    requirements: [INSUMOS, RUPE, MONEDA],
    quoting: { currency: null, vatBasis: null, partialItemsAllowed: null, maxPrice: null, priceAdjustment: null },
    dates: { siteVisit: null, questionsDeadline: null, opening: null, deliveryMaxDays: null, offerValidityDays: null },
    evaluationCriteria: [],
  }
  const { stored, diagnostics } = storedConditions(data, [{ name: 'pliego_1390749.pdf', url: 'u', text: 'x', pages: null }])
  assert.deepEqual(stored.particulars?.map((p) => p.title), ['Lugares de instalación'])
  assert.deepEqual(diagnostics.droppedParticulars, [
    'Alcance de la instalación (repite «Incluir todos los insumos y materiales requeridos para la instalación»)',
  ])
})

const NO_ARCE: ArceKeyData = {
  publicationDate: null,
  clarifications: null,
  prorrogas: null,
  closing: null,
  opening: null,
  electronic: null,
  contactName: null,
  contactEmail: null,
  contactPhone: null,
  pliegoUrl: null,
}

test('CD 126: Moneda / IVA is one line in Datos clave (the quoting requirement is not there)', () => {
  const data = {
    overview: 'x',
    particulars: [],
    requirements: [INSUMOS, RUPE, MONEDA],
    quoting: {
      currency: { value: 'UYU' as const, citation: cite('en MONEDA NACIONAL') },
      vatBasis: { value: 'CON_IVA' as const, citation: cite('con IMPUESTOS INCLUIDOS') },
      partialItemsAllowed: null,
      maxPrice: null,
      priceAdjustment: null,
    },
    dates: { siteVisit: null, questionsDeadline: null, opening: null, deliveryMaxDays: null, offerValidityDays: null },
    evaluationCriteria: [],
  }
  const { stored } = storedConditions(data, [{ name: 'pliego_1390749.pdf', url: 'u', text: 'x', pages: null }])
  const currency = keyDataFacts(NO_ARCE, stored).find((f) => f.key === 'currency')
  assert.equal(currency?.value, 'Pesos uruguayos · Precios con IVA incluido')
  assert.equal(currency?.citation?.quote, 'con IMPUESTOS INCLUIDOS')

  // In the checklist it folds into "Forma de cotizar", and its coverage counts for that row.
  const checklist = (covered: string[]) =>
    buildChecklist({
      conditions: stored,
      arceOpening: null,
      checks: new Map(),
      coverage: { covered: new Set(covered) },
      proposalText: 'texto',
    })
  const notYet = checklist(['incluir-insumos-instalacion'])
  assert.deepEqual(notYet.inProposal.map((r) => r.key), ['incluir-insumos-instalacion'])
  assert.equal(notYet.quoting?.key, QUOTING_ROW_KEY)
  assert.equal(notYet.quoting?.status, 'NOT_COVERED')
  assert.equal(notYet.quoting?.missingText, 'La propuesta no menciona: Cotizar en moneda nacional (pesos uruguayos) con impuestos incluidos')
  assert.equal(notYet.total, 3) // insumos, RUPE, forma de cotizar
  const done = checklist(['incluir-insumos-instalacion', 'cotizar-moneda-nacional-con-impuestos'])
  assert.equal(done.quoting?.status, 'COVERED')
  assert.equal(done.ready, 2)
  // A quote error keeps "Forma de cotizar" not ready.
  const withError = buildChecklist({
    conditions: stored,
    arceOpening: null,
    checks: new Map(),
    coverage: { covered: new Set(['cotizar-moneda-nacional-con-impuestos']) },
    proposalText: 'texto',
    quoteIssues: [{ level: 'error', message: 'Moneda distinta' }],
  })
  assert.equal(withError.quoting?.status, 'NOT_COVERED')
})
