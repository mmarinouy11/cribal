// Run with: npm test (ts-node + Node's built-in test runner).

import assert from 'node:assert/strict'
import test from 'node:test'
import {
  arceTenderId,
  closedBeforeAiReason,
  promotionDecision,
  staleOpenReason,
  STALE_UNKNOWN_CLOSING_DAYS,
  unknownClosingDecision,
} from '../closing-evidence'

const NOW = new Date('2026-12-07T15:00:00Z')
const DAY = 24 * 60 * 60 * 1000
const days = (n: number) => new Date(NOW.getTime() + n * DAY)
// Closing dates are stored as Montevideo wall time; a few days away is safely
// future/past whatever the +3h convention.
const FUTURE = days(5)
const PAST = days(-5)

const base = { adjudicated: false, detailClosing: null, rssClosing: null, storedClosing: null }

test('promotion: unknown closing date is not promoted (sin_fecha)', () => {
  assert.deepEqual(promotionDecision(base, NOW), { promote: false, reason: 'sin_fecha' })
})

test('promotion: past closing is vencida, adjudicated is adjudicada', () => {
  assert.deepEqual(promotionDecision({ ...base, detailClosing: PAST }, NOW), { promote: false, reason: 'vencida' })
  assert.deepEqual(promotionDecision({ ...base, rssClosing: PAST }, NOW), { promote: false, reason: 'vencida' })
  assert.deepEqual(promotionDecision({ ...base, adjudicated: true, detailClosing: FUTURE }, NOW), {
    promote: false,
    reason: 'adjudicada',
  })
})

test('promotion: a future closing from any source promotes, with that date', () => {
  assert.deepEqual(promotionDecision({ ...base, detailClosing: FUTURE }, NOW), { promote: true, closingDate: FUTURE })
  // Detail page without dates (post-close reduced page) but the RSS still has it.
  assert.deepEqual(promotionDecision({ ...base, rssClosing: FUTURE }, NOW), { promote: true, closingDate: FUTURE })
  assert.deepEqual(promotionDecision({ ...base, storedClosing: FUTURE }, NOW), { promote: true, closingDate: FUTURE })
  // The detail page wins over the RSS text.
  assert.deepEqual(promotionDecision({ ...base, detailClosing: FUTURE, rssClosing: PAST }, NOW), {
    promote: true,
    closingDate: FUTURE,
  })
})

test('pipeline: no closing date + published > 21 days ago → CERRADA', () => {
  const old = { status: 'NUEVA', closingDate: null, publicationDate: days(-(STALE_UNKNOWN_CLOSING_DAYS + 1)) }
  assert.equal(unknownClosingDecision(old, NOW), 'close')
  // Concurso de Precios 4/2026, published 17/11 → 20 days before 07/12: kept.
  assert.equal(
    unknownClosingDecision({ status: 'NUEVA', closingDate: null, publicationDate: new Date('2026-11-17T12:00:00Z') }, NOW),
    'keep-unknown'
  )
  // 7004/2026, published 03/11 → 34 days: closed.
  assert.equal(
    unknownClosingDecision({ status: 'NUEVA', closingDate: null, publicationDate: new Date('2026-11-03T12:00:00Z') }, NOW),
    'close'
  )
})

test('pipeline: no closing date but recent (or unknown publication) → kept with the label', () => {
  assert.equal(unknownClosingDecision({ status: 'NUEVA', closingDate: null, publicationDate: days(-3) }, NOW), 'keep-unknown')
  assert.equal(unknownClosingDecision({ status: 'NUEVA', closingDate: null, publicationDate: null }, NOW), 'keep-unknown')
  // Triaged by the user: never closed here.
  assert.equal(
    unknownClosingDecision({ status: 'PROCESANDO', closingDate: null, publicationDate: days(-60) }, NOW),
    'keep-unknown'
  )
  assert.equal(unknownClosingDecision({ status: 'NUEVA', closingDate: FUTURE, publicationDate: days(-60) }, NOW), 'known')
})

test('global_tenders is keyed by the bare ARCE id, not by opportunityId', () => {
  assert.equal(arceTenderId({ externalId: '1372026', opportunityId: 'arce|1372026' }), '1372026')
  assert.equal(arceTenderId({ externalId: null, opportunityId: 'arce|1372026' }), '1372026')
  assert.equal(arceTenderId({ externalId: '', opportunityId: 'arce|1372026' }), '1372026')
})

test('cleanup reasons: adjudication from enrichment or the cached page, or no date and old', () => {
  const opp = { status: 'NUEVA', closingDate: FUTURE, publicationDate: days(-5), similarAdjudications: null }
  assert.equal(staleOpenReason(opp, null, NOW), null)
  assert.equal(
    staleOpenReason({ ...opp, similarAdjudications: { resolution: 'Adjudicada parcialmente' } }, null, NOW),
    'adjudicación (Adjudicada parcialmente)'
  )
  // Market analysis stores an ARRAY of similar awards: not a resolution of this call.
  assert.equal(staleOpenReason({ ...opp, similarAdjudications: [{ resolution: 'x' }] }, null, NOW), null)
  assert.equal(staleOpenReason(opp, 'Desierta', NOW), 'adjudicación (Desierta)')
  assert.equal(
    staleOpenReason({ ...opp, closingDate: null, publicationDate: days(-30) }, null, NOW),
    'sin fecha y antigua'
  )
  assert.equal(staleOpenReason({ ...opp, closingDate: null, publicationDate: days(-3) }, null, NOW), null)
  assert.equal(staleOpenReason({ ...opp, status: 'PROCESANDO', closingDate: null, publicationDate: days(-60) }, 'Desierta', NOW), null)
})

// MAIL1.3: the closed-call filter applied before the AI (same rule as before the digest).
test('closedBeforeAiReason: adjudicated, expired, undated and old, open', () => {
  const now = new Date('2026-12-14T15:00:00Z') // 14/12 12:00 Montevideo
  const daysAgo = (d: number) => new Date(now.getTime() - d * 24 * 60 * 60 * 1000)
  const base = { adjudicated: false, detailFetched: true, closing: null, publicationDate: daysAgo(3) }
  const candidates = [
    { id: 'adjudicado', evidence: { ...base, adjudicated: true, closing: new Date('2026-12-20T10:00:00Z') } },
    { id: 'vencido', evidence: { ...base, closing: new Date('2026-12-10T10:00:00Z') } },
    { id: 'sin-fecha-25-dias', evidence: { ...base, publicationDate: daysAgo(25) } },
    { id: 'abierto', evidence: { ...base, closing: new Date('2026-12-18T10:00:00Z') } },
  ]
  const reasons = candidates.map((c) => [c.id, closedBeforeAiReason(c.evidence, now)])
  assert.deepEqual(reasons, [
    ['adjudicado', 'adjudicada'],
    ['vencido', 'vencida'],
    ['sin-fecha-25-dias', 'sin_fecha_antigua'],
    ['abierto', null],
  ])
  const sent = candidates.filter((c) => closedBeforeAiReason(c.evidence, now) === null).map((c) => c.id)
  assert.deepEqual(sent, ['abierto'])
})

test('closedBeforeAiReason: undated but recent, or ARCE did not answer → still classified', () => {
  const now = new Date('2026-12-14T15:00:00Z')
  const old = new Date(now.getTime() - 25 * 24 * 60 * 60 * 1000)
  const recent = new Date(now.getTime() - 5 * 24 * 60 * 60 * 1000)
  assert.equal(closedBeforeAiReason({ adjudicated: false, detailFetched: true, closing: null, publicationDate: recent }, now), null)
  assert.equal(closedBeforeAiReason({ adjudicated: false, detailFetched: false, closing: null, publicationDate: old }, now), null)
  assert.equal(closedBeforeAiReason({ adjudicated: false, detailFetched: true, closing: null, publicationDate: null }, now), null)
})
