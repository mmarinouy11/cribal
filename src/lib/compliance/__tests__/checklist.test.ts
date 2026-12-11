import assert from 'node:assert/strict'
import test from 'node:test'
import { buildChecklist, deadlineText, dueText, proposalReview, reviewBase, reviewCount } from '../checklist'
import type { StoredConditions } from '@/lib/tender-conditions/stored'
import type { Requirement } from '@/lib/tender-conditions/schema'

const cite = (quote: string, valueVerified?: boolean) => ({ document: 'pliego.pdf', page: 1, quote, verified: true, ...(valueVerified === undefined ? {} : { valueVerified }) })
const req = (over: Partial<Requirement> & Pick<Requirement, 'key' | 'title' | 'category'>): Requirement => ({
  detail: null,
  mandatory: true,
  exclusionary: false,
  dueAt: null,
  citation: cite('cita'),
  ...over,
})

/** CD 126/2026 (1390749, Policía Caminera), as extracted with schema v2 (no handling: derived). */
function cd126(): StoredConditions {
  return {
    overview: 'Compra de equipos de aire acondicionado con instalación.',
    particulars: [],
    requirements: [
      req({ key: 'instalacion-insumos', title: 'Instalación con todos los insumos', category: 'TECNICO' }),
      req({ key: 'norma-tecnica-2-2019', title: 'Norma Técnica 2/2019', category: 'NORMA' }),
      req({ key: 'rupe', title: 'Inscripción en RUPE', category: 'ADMINISTRATIVO', exclusionary: true }),
      req({ key: 'oferta-pdf-firmada', title: 'Oferta en PDF membretada y firmada', category: 'DOCUMENTO' }),
      req({
        key: 'visita',
        title: 'Visita (Unidad Base L-V 8 a 13)',
        category: 'VISITA',
        mandatory: false,
        // The model invented 18/12/2025 for the visit: value not in its quote.
        dueAt: '2025-12-18',
        citation: cite('Las visitas podrán realizarse de lunes a viernes de 8 a 13', false),
      }),
      req({ key: 'cuenta-bancaria', title: 'Número de cuenta bancaria', category: 'OTRO', handling: 'DATA' }),
    ],
    quoting: { currency: null, vatBasis: null, partialItemsAllowed: null, maxPrice: null, priceAdjustment: null },
    dates: {
      siteVisit: null,
      questionsDeadline: { value: '2026-12-16T12:00', citation: cite('consultas hasta el 16/12/2026 a las 12:00', true) },
      opening: { value: '2025-12-19T11:00', citation: cite('apertura', false) },
      deliveryMaxDays: null,
      offerValidityDays: null,
    },
    evaluationCriteria: [],
    documents: [],
    verification: { total: 0, verified: 0 },
  }
}

const NOW = new Date('2026-12-10T15:00:00Z') // Thursday 10/12/2026, 12:00 in Montevideo
const ARCE = '2026-12-19T11:00'

test('CD 126: three groups by handling, counts and the excluyentes still pending', () => {
  const list = buildChecklist({ conditions: cd126(), arceOpening: ARCE, checks: new Map(), coverage: null, proposalText: null, now: NOW })
  assert.deepEqual(list.inProposal.map((r) => r.key), ['instalacion-insumos', 'norma-tecnica-2-2019', 'oferta-pdf-firmada'])
  assert.deepEqual(list.external.map((r) => r.key), ['rupe', 'visita'])
  assert.deepEqual(list.data.map((r) => r.key), ['cuenta-bancaria'])
  // "N de M gestiones listas": only the EXTERNAL requirements.
  assert.equal(list.total, 2)
  assert.equal(list.ready, 0)
  assert.equal(list.pendingExternal, 2)
  assert.deepEqual(list.exclusionaryPending.map((r) => r.key), ['rupe'])
  assert.deepEqual(list.notMentioned, []) // no proposal yet
  assert.equal(list.inProposal[0].status, 'NO_PROPOSAL')
  // The invented visit date is never used as a deadline.
  assert.equal(list.external.find((r) => r.key === 'visita')?.due, null)
  assert.equal(list.external.find((r) => r.key === 'visita')?.badge, 'OPCIONAL')
})

test('checks and coverage: DONE / NA are ready; covered IN_PROPOSAL rows too; uncovered say what is missing', () => {
  const list = buildChecklist({
    conditions: cd126(),
    arceOpening: ARCE,
    checks: new Map([
      ['rupe', { status: 'DONE' as const, note: 'Activo desde 2024' }],
      ['visita', { status: 'NA' as const, note: null }],
    ]),
    coverage: { covered: new Set(['norma-tecnica-2-2019', 'oferta-pdf-firmada']) },
    proposalText: 'Plazo de entrega: [COMPLETAR: plazo de entrega]. Cuenta: [COMPLETAR: cuenta bancaria].',
    now: NOW,
  })
  assert.equal(list.ready, 2)
  assert.equal(list.pendingExternal, 0)
  assert.deepEqual(list.exclusionaryPending, [])
  assert.deepEqual(list.notMentioned.map((r) => r.key), ['instalacion-insumos'])
  const install = list.inProposal.find((r) => r.key === 'instalacion-insumos')
  assert.equal(install?.status, 'NOT_COVERED')
  assert.equal(install?.missingText, 'La propuesta no menciona: Instalación con todos los insumos')
  assert.equal(list.external.find((r) => r.key === 'rupe')?.note, 'Activo desde 2024')
  assert.deepEqual(list.markers, ['plazo de entrega', 'cuenta bancaria'])
})

test('next trusted deadline: questions before the ARCE opening; invented dates ignored', () => {
  const list = buildChecklist({ conditions: cd126(), arceOpening: ARCE, checks: new Map(), coverage: null, proposalText: null, now: NOW })
  assert.deepEqual(list.nextDeadline && { label: list.nextDeadline.label, value: list.nextDeadline.value }, {
    label: 'Consultas',
    value: '2026-12-16T12:00',
  })
  assert.equal(deadlineText({ label: 'Visita', value: '2026-12-15T10:00' }), 'Visita vence el 15/12 10:00')
  // After the questions deadline, the opening (from ARCE, not the pliego's 2025) is next.
  const later = buildChecklist({
    conditions: cd126(),
    arceOpening: ARCE,
    checks: new Map(),
    coverage: null,
    proposalText: null,
    now: new Date('2026-12-17T15:00:00Z'),
  })
  assert.deepEqual(later.nextDeadline?.value, ARCE)
})

test('CM 7/2026: documents due at the opening take ARCE\'s date, with business days and urgency', () => {
  const c = cd126()
  c.requirements = [
    req({ key: 'formulario-identificacion', title: 'Formulario de identificación', category: 'DOCUMENTO', dueAt: '2025-12-19T11:00' }),
  ]
  const list = buildChecklist({ conditions: c, arceOpening: ARCE, checks: new Map(), coverage: null, proposalText: null, now: NOW })
  const row = list.external[0]
  assert.equal(row.due, ARCE)
  assert.equal(row.businessDaysLeft, 6) // Fri 11, Mon 14 – Fri 18 (the 19th is a Saturday)
  assert.equal(row.urgency, 'NORMAL')
  assert.equal(dueText(row, NOW), 'vence en 6 días hábiles')
  assert.equal(dueText({ due: '2026-12-09T10:00', businessDaysLeft: null }, NOW), 'venció')
})

test('Revisión antes de enviar: data to complete, what the text does not mention, excluyentes pending', () => {
  const list = buildChecklist({
    conditions: cd126(),
    arceOpening: ARCE,
    checks: new Map([['visita', { status: 'NA' as const, note: null }]]),
    coverage: { covered: new Set(['norma-tecnica-2-2019', 'oferta-pdf-firmada']) },
    proposalText: 'texto guardado',
    now: NOW,
  })
  const base = reviewBase(list)
  // The text being edited: its marker names the bank account, so the pliego's request is not listed twice.
  const review = proposalReview(base, 'Plazo: [COMPLETAR: plazo de entrega]. Cuenta: [COMPLETAR: número de cuenta bancaria].')
  assert.deepEqual(review.markers, ['plazo de entrega', 'número de cuenta bancaria'])
  assert.deepEqual(review.dataRequests, [])
  assert.deepEqual(review.notMentioned, [{ key: 'instalacion-insumos', title: 'Instalación con todos los insumos' }])
  assert.deepEqual(review.exclusionaryPending, [{ key: 'rupe', title: 'Inscripción en RUPE' }])
  assert.equal(reviewCount(review), 4)
  // Without the marker the pliego's request shows ("El pliego pide:").
  assert.deepEqual(proposalReview(base, 'sin marcadores').dataRequests.map((r) => r.key), ['cuenta-bancaria'])
  // Everything resolved: "Listo para exportar".
  const done = buildChecklist({
    conditions: cd126(),
    arceOpening: ARCE,
    checks: new Map([
      ['rupe', { status: 'DONE' as const, note: null }],
      ['visita', { status: 'NA' as const, note: null }],
    ]),
    coverage: { covered: new Set(['instalacion-insumos', 'norma-tecnica-2-2019', 'oferta-pdf-firmada', 'cuenta-bancaria']) },
    proposalText: 'texto',
    now: NOW,
  })
  assert.equal(reviewCount(proposalReview(reviewBase(done), 'texto final')), 0)
})
