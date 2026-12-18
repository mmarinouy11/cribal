import assert from 'node:assert/strict'
import test from 'node:test'
import { applyArceDates, relativeRule, shiftWallDate } from '../arce-dates'
import { storedConditions } from '../generate'
import { keyDataFacts, valueMismatchCount } from '../view'
import { buildChecklist } from '@/lib/compliance/checklist'
import type { StoredConditions } from '../stored'
import type { Requirement, TenderConditionsData } from '../schema'

const cite = (quote: string, valueVerified?: boolean) => ({
  document: 'pliego.pdf',
  page: 1,
  quote,
  verified: true,
  ...(valueVerified === undefined ? {} : { valueVerified }),
})
const req = (over: Partial<Requirement> & Pick<Requirement, 'key' | 'title'>): Requirement => ({
  category: 'DOCUMENTO',
  detail: null,
  mandatory: true,
  exclusionary: false,
  dueAt: null,
  citation: cite('cita'),
  ...over,
})
const conditions = (over: Partial<StoredConditions>): StoredConditions => ({
  overview: 'x',
  particulars: [],
  requirements: [],
  quoting: { currency: null, vatBasis: null, partialItemsAllowed: null, maxPrice: null, priceAdjustment: null },
  dates: { siteVisit: null, questionsDeadline: null, opening: null, deliveryMaxDays: null, offerValidityDays: null },
  evaluationCriteria: [],
  documents: [],
  verification: { total: 0, verified: 0 },
  ...over,
})

// 1373339 (Convenio Marco 7/2026): ARCE closes and opens on 21/12/2026 11:00.
const CONVENIO_ARCE = { closing: '2026-12-21T11:00', opening: '2026-12-21T11:00' }
const QUESTIONS_QUOTE = 'Las consultas podrán realizarse hasta 5 (cinco) días hábiles antes de la fecha prevista para la apertura'

test('relative rules: business and calendar days, before / after the opening', () => {
  assert.deepEqual(relativeRule(QUESTIONS_QUOTE), { days: 5, unit: 'habiles', direction: 'before' })
  assert.deepEqual(relativeRule('dentro de los diez (10) días corridos siguientes a la apertura'), { days: 10, unit: 'corridos', direction: 'after' })
  assert.equal(relativeRule('las consultas se recibirán hasta el 14/12/2026'), null)
  assert.equal(relativeRule('5 días hábiles desde la notificación'), null) // another anchor: not calculated
  // Monday 21/12 − 5 business days = Monday 14/12 (the weekend skipped).
  assert.equal(shiftWallDate('2026-12-21T11:00', { days: 5, unit: 'habiles', direction: 'before' }), '2026-12-14')
  assert.equal(shiftWallDate('2026-12-18', { days: 1, unit: 'habiles', direction: 'after' }), '2026-12-21')
  assert.equal(shiftWallDate('2026-12-21', { days: 10, unit: 'corridos', direction: 'after' }), '2026-12-31')
  // UY holidays are not business days: 2 hábiles before Mon 28/12 skips Navidad (Fri 25/12).
  assert.equal(shiftWallDate('2026-12-28', { days: 2, unit: 'habiles', direction: 'before' }), '2026-12-23')
})

test('1373339: questionsDeadline "5 días hábiles antes de la apertura" is Calculado, not "fuera de cita"', () => {
  const c = conditions({
    dates: {
      siteVisit: null,
      questionsDeadline: { value: '2026-12-14', citation: cite(QUESTIONS_QUOTE, false) },
      opening: null,
      deliveryMaxDays: null,
      offerValidityDays: null,
    },
  })
  const out = applyArceDates(c, CONVENIO_ARCE)
  const q = out.dates.questionsDeadline
  assert.equal(q?.value, '2026-12-14')
  assert.equal(q?.citation.valueVerified, true)
  assert.deepEqual(q?.citation.valueBasis, {
    kind: 'CALCULATED',
    rule: '5 días hábiles antes de la apertura (21/12/2026 11:00, según ARCE)',
  })
  // The stored version is not changed.
  assert.equal(c.dates.questionsDeadline?.citation.valueVerified, false)
  // A wrong value from the model: the calculation wins.
  const wrong = conditions({ dates: { ...c.dates, questionsDeadline: { value: '2026-12-15', citation: cite(QUESTIONS_QUOTE, false) } } })
  assert.equal(applyArceDates(wrong, CONVENIO_ARCE).dates.questionsDeadline?.value, '2026-12-14')
  // A prórroga in ARCE moves it (Navidad, Fri 25/12, is not a business day).
  assert.equal(
    applyArceDates(c, { closing: '2026-12-28T11:00', opening: '2026-12-28T11:00' }).dates.questionsDeadline?.value,
    '2026-12-18'
  )
  // Datos clave (no ARCE clarifications): the calculated date, verified, with its badge data.
  const fact = keyDataFacts(
    { publicationDate: null, clarifications: null, prorrogas: null, closing: CONVENIO_ARCE.closing, opening: CONVENIO_ARCE.opening, electronic: null, contactName: null, contactEmail: null, contactPhone: null, pliegoUrl: null },
    out
  ).find((f) => f.key === 'questions')
  assert.equal(fact?.value, '14/12/2026')
  assert.equal(fact?.unverified, false)
  assert.equal(fact?.citation?.valueBasis?.kind, 'CALCULATED')
})

test('1373339: a requirement due at ARCE\'s closing / opening is valid "según ARCE"', () => {
  const c = conditions({
    requirements: [req({ key: 'oferta-en-linea', title: 'Oferta en línea', dueAt: '2026-12-21T11:00', citation: cite('La oferta se ingresará en línea', false) })],
  })
  const r = applyArceDates(c, CONVENIO_ARCE).requirements[0]
  assert.equal(r.dueAt, '2026-12-21T11:00')
  assert.equal(r.citation.valueVerified, true)
  assert.deepEqual(r.citation.valueBasis, { kind: 'ARCE' })
})

test('1390749: dueAt at the pliego\'s own (wrong-year) opening becomes ARCE\'s opening, and the checklist uses it', () => {
  const pliegoOpening = { value: '2025-12-18T11:00', citation: cite('apertura el 18/12/2025 a las 11:00') }
  const c = conditions({
    dates: { siteVisit: null, questionsDeadline: null, opening: pliegoOpening, deliveryMaxDays: null, offerValidityDays: null },
    requirements: [
      req({ key: 'oferta-pdf', title: 'Oferta en PDF membretada y firmada', dueAt: '2025-12-18T11:00', citation: cite('hasta el 18/12/2025 a las 11:00') }),
      // Without the pliego's opening: ARCE's opening but for the year.
      req({ key: 'rupe', title: 'RUPE activo', category: 'ADMINISTRATIVO', handling: 'EXTERNAL', dueAt: '2025-12-18T11:00', citation: cite('al 18/12/2025 11:00', true) }),
    ],
  })
  const arce = { closing: '2026-12-18T11:00', opening: '2026-12-18T11:00' }
  const out = applyArceDates(c, arce)
  for (const r of out.requirements) {
    assert.equal(r.dueAt, '2026-12-18T11:00')
    assert.deepEqual(r.citation.valueBasis, { kind: 'ARCE' })
  }
  const rupe = buildChecklist({ conditions: out, arceOpening: arce.opening, checks: new Map(), coverage: null, proposalText: null, now: new Date('2026-12-11T15:00:00Z') }).external[0]
  assert.equal(rupe.due, '2026-12-18T11:00')
  // A date the call does not have is left as it is.
  const other = conditions({ requirements: [req({ key: 'x', title: 'Muestras', dueAt: '2026-12-10', citation: cite('entregar muestras', false) })] })
  assert.equal(applyArceDates(other, arce).requirements[0].citation.valueVerified, false)
})

test('generation: ARCE / calculated dates are not logged nor counted as "valor fuera de su cita"', () => {
  const data: TenderConditionsData = {
    overview: 'Convenio marco',
    particulars: [],
    requirements: [req({ key: 'oferta-en-linea', title: 'Oferta en línea', dueAt: '2026-12-21T11:00', citation: cite('La oferta se ingresará en línea') })],
    quoting: { currency: null, vatBasis: null, partialItemsAllowed: null, maxPrice: null, priceAdjustment: null },
    dates: {
      siteVisit: null,
      questionsDeadline: { value: '2026-12-14', citation: cite(QUESTIONS_QUOTE) },
      opening: null,
      deliveryMaxDays: null,
      offerValidityDays: null,
    },
    evaluationCriteria: [],
  }
  const docs = [{ name: 'pliego.pdf', url: 'u', text: `${QUESTIONS_QUOTE}. La oferta se ingresará en línea.`, pages: null }]
  const without = storedConditions(structuredClone(data), docs)
  assert.equal(without.diagnostics.mismatches.length, 2)
  const withArce = storedConditions(structuredClone(data), docs, CONVENIO_ARCE)
  assert.deepEqual(withArce.diagnostics.mismatches, [])
  assert.equal(withArce.verification.valueMismatches, 0)
  // The stored version keeps the model's values (reconciled again when reading).
  assert.equal(withArce.stored.dates.questionsDeadline?.citation.valueBasis, undefined)
})

test('the "dato(s) que no figuran en su cita" count is the one of the version shown', () => {
  const c = conditions({
    requirements: [
      req({ key: 'a', title: 'Oferta en línea', dueAt: '2026-12-21T11:00', citation: cite('en línea', false) }),
      req({ key: 'b', title: 'Muestras', dueAt: '2026-12-10', citation: cite('muestras', false) }),
    ],
  })
  assert.equal(valueMismatchCount(c), 2)
  assert.equal(valueMismatchCount(applyArceDates(c, CONVENIO_ARCE)), 1)
})
