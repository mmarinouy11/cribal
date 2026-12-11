import assert from 'node:assert/strict'
import test from 'node:test'
import { AUTO_PREFIX, autoExcerpt, isAutoCheck, matchRequirements, planRemap } from '../remap'
import { retiredRequirements } from '../generate'
import { buildChecklist } from '@/lib/compliance/checklist'
import { coveredKeys } from '@/lib/compliance/coverage'
import type { StoredConditions } from '../stored'
import type { Requirement } from '../schema'

const cite = (quote: string) => ({ document: 'pliego.pdf', page: 1, quote, verified: true })
const req = (over: Partial<Requirement> & Pick<Requirement, 'key' | 'title' | 'category'>): Requirement => ({
  detail: null,
  mandatory: true,
  exclusionary: false,
  dueAt: null,
  citation: cite(`cita de ${over.key}`),
  ...over,
})

const OLD: Requirement[] = [
  req({ key: 'inscripcion-en-rupe', title: 'Inscripción en RUPE', category: 'ADMINISTRATIVO' }),
  req({ key: 'garantia-de-mantenimiento-de-oferta', title: 'Garantía de mantenimiento de oferta', category: 'GARANTIA' }),
  req({ key: 'visita-obligatoria', title: 'Visita obligatoria', category: 'VISITA', citation: cite('Se realizará una visita obligatoria al sitio') }),
  req({ key: 'certificado-bps', title: 'Certificado de BPS vigente', category: 'DOCUMENTO' }),
]

// The same pliego, regenerated: one title unchanged, one slightly different,
// one renamed but with the same citation, and one gone.
const NEW: Requirement[] = [
  req({ key: 'inscripcion-en-rupe', title: 'Inscripción en RUPE', category: 'ADMINISTRATIVO' }),
  req({ key: 'garantia-de-mantenimiento-de-la-oferta', title: 'Garantía de mantenimiento de la oferta', category: 'GARANTIA' }),
  req({ key: 'visita-al-sitio', title: 'Recorrida por el lugar', category: 'VISITA', citation: cite('Se realizará una visita  obligatoria al sitio.') }),
  req({ key: 'muestras', title: 'Entrega de muestras', category: 'DOCUMENTO' }),
]

test('matchRequirements: same key, similar title in the same category, same citation', () => {
  const m = matchRequirements(OLD, NEW)
  assert.equal(m.mapping.get('inscripcion-en-rupe'), 'inscripcion-en-rupe')
  assert.equal(m.mapping.get('garantia-de-mantenimiento-de-oferta'), 'garantia-de-mantenimiento-de-la-oferta')
  assert.equal(m.mapping.get('visita-obligatoria'), 'visita-al-sitio')
  assert.deepEqual(m.removed.map((r) => r.key), ['certificado-bps'])
  assert.deepEqual(m.handlingChanged, [])
})

test('matchRequirements: a similar title in another category is not a match', () => {
  const m = matchRequirements(
    [req({ key: 'muestras', title: 'Entrega de muestras', category: 'DOCUMENTO' })],
    [req({ key: 'entrega-muestras', title: 'Entrega de las muestras', category: 'TECNICO' })]
  )
  assert.equal(m.mapping.size, 0)
})

test('matchRequirements: a handling change is reported (its auto rows go)', () => {
  const m = matchRequirements(
    [req({ key: 'cuenta', title: 'Cuenta bancaria', category: 'OTRO', handling: 'IN_PROPOSAL' })],
    [req({ key: 'cuenta', title: 'Cuenta bancaria', category: 'OTRO', handling: 'DATA' })]
  )
  assert.deepEqual(m.handlingChanged, ['cuenta'])
})

test('regeneration with slightly different titles keeps the marks of every opportunity', () => {
  const { mapping } = matchRequirements(OLD, NEW)
  const rows = [
    { id: 'aaaaaaaa-1', opportunityId: 'opp1', requirementKey: 'inscripcion-en-rupe' },
    { id: 'bbbbbbbb-1', opportunityId: 'opp1', requirementKey: 'garantia-de-mantenimiento-de-oferta' },
    { id: 'cccccccc-1', opportunityId: 'opp1', requirementKey: 'visita-obligatoria' },
    { id: 'dddddddd-2', opportunityId: 'opp2', requirementKey: 'garantia-de-mantenimiento-de-oferta' },
    { id: 'eeeeeeee-2', opportunityId: 'opp2', requirementKey: 'certificado-bps' },
  ]
  assert.deepEqual(planRemap(rows, mapping), [
    { id: 'bbbbbbbb-1', key: 'garantia-de-mantenimiento-de-la-oferta' },
    { id: 'cccccccc-1', key: 'visita-al-sitio' },
    { id: 'dddddddd-2', key: 'garantia-de-mantenimiento-de-la-oferta' },
  ])
})

test('planRemap: a key already taken keeps the moving row (never deleted)', () => {
  const rows = [
    { id: 'aaaaaaaa-1', opportunityId: 'opp1', requirementKey: 'viejo' },
    { id: 'bbbbbbbb-1', opportunityId: 'opp1', requirementKey: 'nuevo' },
  ]
  // "nuevo" stays (no mapping for it): "viejo" keeps its key.
  assert.deepEqual(planRemap(rows, new Map([['viejo', 'nuevo']])), [])
  // Two old keys onto one new key: the second gets its old key back.
  const two = [
    { id: 'aaaaaaaa-1', opportunityId: 'opp1', requirementKey: 'a' },
    { id: 'bbbbbbbb-1', opportunityId: 'opp1', requirementKey: 'b' },
  ]
  assert.deepEqual(planRemap(two, new Map([['a', 'x'], ['b', 'x']])), [{ id: 'aaaaaaaa-1', key: 'x' }])
})

function conditions(requirements: Requirement[], retired?: { key: string; title: string }[]): StoredConditions {
  return {
    overview: 'Pliego de prueba.',
    particulars: [],
    requirements,
    quoting: { currency: null, vatBasis: null, partialItemsAllowed: null, maxPrice: null, priceAdjustment: null },
    dates: { siteVisit: null, questionsDeadline: null, opening: null, deliveryMaxDays: null, offerValidityDays: null },
    evaluationCriteria: [],
    documents: [],
    verification: { total: 0, verified: 0 },
    ...(retired ? { retiredRequirements: retired } : {}),
  }
}

test('a removed requirement with a manual mark goes to "Ya no figuran en el pliego actual"', () => {
  const match = matchRequirements(OLD, NEW)
  const retired = retiredRequirements(conditions(OLD), match, NEW)
  assert.deepEqual(retired, [{ key: 'certificado-bps', title: 'Certificado de BPS vigente' }])
  const list = buildChecklist({
    conditions: conditions(NEW, retired),
    arceOpening: null,
    checks: new Map([
      ['inscripcion-en-rupe', { status: 'DONE' as const, note: null }],
      ['certificado-bps', { status: 'DONE' as const, note: 'Vence en marzo' }],
      // An automatic coverage row of a removed requirement is not a person's mark.
      ['muestras-viejas', { status: 'DONE' as const, note: `${AUTO_PREFIX}texto` }],
    ]),
    coverage: null,
    proposalText: null,
  })
  assert.deepEqual(list.orphans, [{ key: 'certificado-bps', title: 'Certificado de BPS vigente', status: 'DONE', note: 'Vence en marzo' }])
  assert.equal(list.external.find((r) => r.key === 'inscripcion-en-rupe')?.status, 'DONE')
})

test('retiredRequirements: accumulates, and a requirement that comes back leaves the list', () => {
  const before = conditions(NEW, [{ key: 'certificado-bps', title: 'Certificado de BPS vigente' }])
  const back = [...NEW, req({ key: 'certificado-bps', title: 'Certificado de BPS vigente', category: 'DOCUMENTO' })]
  assert.deepEqual(retiredRequirements(before, { removed: [] }, back), [])
  const gone = retiredRequirements(before, { removed: [NEW[3]] }, NEW.slice(0, 3))
  assert.deepEqual(gone.map((r) => r.key), ['certificado-bps', 'muestras'])
})

test('automatic coverage never overwrites a manual mark', () => {
  // A person's mark (no "auto:" prefix) on an EXTERNAL requirement.
  assert.equal(isAutoCheck({ status: 'DONE', note: 'Lo presentamos el lunes' }, 'EXTERNAL'), false)
  assert.equal(isAutoCheck({ status: 'NA', note: null }, 'IN_PROPOSAL'), false)
  assert.equal(isAutoCheck({ status: 'DONE', note: `${AUTO_PREFIX}Ofrecemos garantía` }, 'IN_PROPOSAL'), true)
  // Legacy coverage rows (before the prefix): IN_PROPOSAL + DONE + excerpt.
  assert.equal(isAutoCheck({ status: 'DONE', note: 'Ofrecemos garantía' }, 'IN_PROPOSAL'), true)
  assert.equal(autoExcerpt(`${AUTO_PREFIX}Ofrecemos garantía`), 'Ofrecemos garantía')

  // The checklist ignores automatic rows on EXTERNAL requirements: still pending.
  const list = buildChecklist({
    conditions: conditions([req({ key: 'rupe', title: 'Inscripción en RUPE', category: 'ADMINISTRATIVO' })]),
    arceOpening: null,
    checks: new Map([['rupe', { status: 'DONE' as const, note: `${AUTO_PREFIX}Estamos en RUPE` }]]),
    coverage: null,
    proposalText: null,
  })
  assert.equal(list.external[0].status, 'PENDING')
})

test('coveredKeys: auto rows (prefixed or legacy) whose excerpt is in the text; never a manual NA', () => {
  const reqs = [
    req({ key: 'garantia', title: 'Garantía de 12 meses', category: 'TECNICO' }),
    req({ key: 'plazo', title: 'Plazo de entrega', category: 'TECNICO' }),
    req({ key: 'marca', title: 'Marca y modelo', category: 'TECNICO' }),
  ]
  const text = 'Ofrecemos garantía de 12 meses. Entregamos en 10 días hábiles.'
  const keys = coveredKeys(
    reqs,
    [
      { requirementKey: 'garantia', status: 'DONE', note: `${AUTO_PREFIX}Ofrecemos garantía de 12 meses` },
      { requirementKey: 'plazo', status: 'DONE', note: 'Entregamos en 10 días hábiles' },
      { requirementKey: 'marca', status: 'NA', note: 'Ofrecemos garantía' },
    ],
    text
  )
  assert.deepEqual(keys, ['garantia', 'plazo'])
})
