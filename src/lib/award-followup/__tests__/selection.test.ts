// Run with: npm test (ts-node + Node's built-in test runner).

import assert from 'node:assert/strict'
import test from 'node:test'
import {
  awardStatusOf,
  dueFollowUps,
  followUpDecision,
  followUpLogLine,
  followUpUntilFor,
  nothingReadable,
  opportunityNeedsFollowUp,
  readProblem,
  type FollowUpOpportunity,
} from '../selection'
import { rssPublications } from '../job'

// Closing 09/12/2026 12:00 Montevideo, stored as wall time (UTC fields = wall numbers).
const CLOSING = new Date('2026-12-09T12:00:00.000Z')
// Real instants: Montevideo is UTC-3.
const at = (iso: string) => new Date(`${iso}-03:00`)

test('what enters: working, bid, or quote lines / compliance marks', () => {
  assert.equal(opportunityNeedsFollowUp({ status: 'PROCESANDO', quoteLines: 0, requirementChecks: 0 }), true)
  assert.equal(opportunityNeedsFollowUp({ status: 'PENDIENTE_RESPUESTA', quoteLines: 0, requirementChecks: 0 }), true)
  assert.equal(opportunityNeedsFollowUp({ status: 'OFERTADA', quoteLines: 0, requirementChecks: 0 }), true)
  assert.equal(opportunityNeedsFollowUp({ status: 'NUEVA', quoteLines: 0, requirementChecks: 0 }), false)
  assert.equal(opportunityNeedsFollowUp({ status: 'DESESTIMADA', quoteLines: 0, requirementChecks: 0 }), false)
  assert.equal(opportunityNeedsFollowUp({ status: 'NUEVA', quoteLines: 2, requirementChecks: 0 }), true)
  assert.equal(opportunityNeedsFollowUp({ status: 'CERRADA', quoteLines: 0, requirementChecks: 1 }), true)
})

test('nothing is checked before the closing instant (Montevideo wall time)', () => {
  const input = { closing: CLOSING, awardStatus: null, awardCheckedAt: null }
  assert.deepEqual(followUpDecision(input, at('2026-12-09T11:59')), { due: false, reason: 'before-closing' })
  assert.deepEqual(followUpDecision(input, at('2026-12-09T12:01')), { due: true, reason: 'daily' })
  assert.deepEqual(followUpDecision({ ...input, closing: null }, at('2026-12-10T13:20')), {
    due: false,
    reason: 'no-closing',
  })
})

test('daily for 30 days: once per Montevideo day', () => {
  const checked = at('2026-12-10T13:20')
  const input = { closing: CLOSING, awardStatus: null, awardCheckedAt: checked }
  assert.equal(followUpDecision(input, at('2026-12-10T22:00')).reason, 'checked-today')
  // 23:30 Montevideo is already the next UTC day, but still the same Montevideo day.
  assert.equal(followUpDecision(input, at('2026-12-10T23:30')).due, false)
  assert.deepEqual(followUpDecision(input, at('2026-12-11T13:20')), { due: true, reason: 'daily' })
  assert.deepEqual(
    followUpDecision({ ...input, awardCheckedAt: at('2027-01-07T13:20') }, at('2027-01-08T11:00')),
    { due: true, reason: 'daily' }
  )
})

test('weekly after 30 days, until 180 days', () => {
  const lastWeek = at('2027-01-20T13:20')
  const input = { closing: CLOSING, awardStatus: null, awardCheckedAt: lastWeek }
  assert.deepEqual(followUpDecision(input, at('2027-01-21T13:20')), { due: false, reason: 'checked-this-week' })
  assert.deepEqual(followUpDecision(input, at('2027-01-26T13:20')), { due: false, reason: 'checked-this-week' })
  assert.deepEqual(followUpDecision(input, at('2027-01-27T13:20')), { due: true, reason: 'weekly' })
  // 180 days after the closing instant (2027-06-07 12:00) it leaves for good.
  assert.equal(followUpUntilFor(CLOSING).toISOString(), at('2027-06-07T12:00').toISOString())
  assert.deepEqual(followUpDecision({ ...input, awardCheckedAt: null }, at('2027-06-07T11:00')), {
    due: true,
    reason: 'weekly',
  })
  assert.deepEqual(followUpDecision({ ...input, awardCheckedAt: null }, at('2027-06-08T13:20')), {
    due: false,
    reason: 'expired',
  })
})

test('a final result takes the call out of follow-up', () => {
  for (const status of ['ADJUDICADA_TOTAL', 'ADJUDICADA_PARCIAL', 'DESIERTA', 'SIN_EFECTO', 'ANULADA', 'OFERTAS_RECHAZADAS']) {
    assert.deepEqual(
      followUpDecision({ closing: CLOSING, awardStatus: status, awardCheckedAt: null }, at('2026-12-15T13:20')),
      { due: false, reason: 'final' }
    )
  }
})

test('an RSS publication after the closing and the last look forces a check', () => {
  const input = { closing: CLOSING, awardStatus: null, awardCheckedAt: at('2027-01-20T13:20') }
  assert.deepEqual(followUpDecision({ ...input, rssPublishedAt: at('2027-01-22T10:00') }, at('2027-01-22T13:20')), {
    due: true,
    reason: 'rss',
  })
  // Already seen (published before our last look): the weekly cadence rules.
  assert.equal(followUpDecision({ ...input, rssPublishedAt: at('2027-01-19T10:00') }, at('2027-01-22T13:20')).due, false)
  // The call's own publication (before the closing) is not a signal.
  assert.equal(
    followUpDecision({ ...input, awardCheckedAt: at('2027-01-22T09:00'), rssPublishedAt: at('2026-11-30T10:00') }, at('2027-01-22T13:20')).due,
    false
  )
})

test('dueFollowUps groups companies by call and anchors to the latest closing (prórroga)', () => {
  const opp = (tenderId: string, over: Partial<FollowUpOpportunity> = {}): FollowUpOpportunity => ({
    tenderId,
    status: 'OFERTADA',
    closingDate: CLOSING,
    quoteLines: 0,
    requirementChecks: 0,
    ...over,
  })
  const now = at('2026-12-09T13:20')
  const due = dueFollowUps(
    [
      opp('1389707'),
      opp('1389707', { status: 'PROCESANDO', closingDate: new Date('2026-12-16T12:00:00.000Z') }), // prórroga
      opp('1400000', { status: 'NUEVA' }), // nobody working it
      opp('1400001', { status: 'DESESTIMADA', quoteLines: 1 }),
      opp('1400002'),
    ],
    new Map([['1400002', { awardStatus: 'DESIERTA', awardCheckedAt: null }]]),
    new Map(),
    now
  )
  // 1389707: the latest closing (16/12) is not reached yet → not due.
  assert.deepEqual(due.map((d) => d.tenderId), ['1400001'])
})

test('award status of ARCE resolution labels', () => {
  assert.equal(awardStatusOf('Adjudicada parcialmente'), 'ADJUDICADA_PARCIAL')
  assert.equal(awardStatusOf('Adjudicada totalmente'), 'ADJUDICADA_TOTAL')
  assert.equal(awardStatusOf('Adjudicada'), 'ADJUDICADA_TOTAL')
  assert.equal(awardStatusOf('Desierta'), 'DESIERTA')
  assert.equal(awardStatusOf('Sin efecto'), 'SIN_EFECTO')
  assert.equal(awardStatusOf('Ofertas rechazadas'), 'OFERTAS_RECHAZADAS')
  assert.equal(awardStatusOf('Rechazada'), 'OFERTAS_RECHAZADAS')
  assert.equal(awardStatusOf('Revocada'), 'ANULADA')
  assert.equal(awardStatusOf(null), null)
})

test('RSS publications: latest per call', () => {
  const item = (id: string, pubDate: string) => ({
    title: 'Compra Directa 1/2026',
    link: `https://www.comprasestatales.gub.uy/consultas/detalle/id/${id}`,
    guid: id,
    pubDate,
    content: '',
    contentSnippet: '',
    sourceFeed: 'f',
  })
  const map = rssPublications([
    { items: [item('1389707', 'Mon, 30 Nov 2026 10:00:00 -0300'), item('1389707', 'Tue, 22 Dec 2026 10:00:00 -0300')] },
    { items: [item('1400000', 'Tue, 22 Dec 2026 09:00:00 -0300')] },
  ])
  assert.equal(map.get('1389707')?.toISOString(), at('2026-12-22T10:00').toISOString())
  assert.equal(map.size, 2)
})

test('daily log line: read errors apart from news', () => {
  assert.equal(
    followUpLogLine({ checked: 4, readErrors: 1, newActas: 1, newAwards: 2 }),
    '[CRIBAL][SEGUIMIENTO] 4 llamados revisados, 1 con error de lectura, 1 actas nuevas, 2 adjudicaciones nuevas'
  )
  assert.equal(nothingReadable({ checked: 3, readErrors: 3, newActas: 0, newAwards: 0 }), true)
  assert.equal(nothingReadable({ checked: 3, readErrors: 2, newActas: 0, newAwards: 0 }), false)
  assert.equal(nothingReadable({ checked: 0, readErrors: 0, newActas: 0, newAwards: 0 }), false)
})

test('a read error is never "no news": no page, an old copy, or a candidate that could not be downloaded', () => {
  assert.equal(readProblem({ source: 'none', error: 'fetch failed (UND_ERR_CONNECT_TIMEOUT)' }), 'página del llamado: fetch failed (UND_ERR_CONNECT_TIMEOUT)')
  // The page "read" from an older cached copy because ARCE did not answer.
  assert.equal(readProblem({ source: 'stale', error: 'HTTP 503' }), 'página del llamado: HTTP 503')
  assert.equal(readProblem({ source: 'cache', error: null }), null)
  assert.equal(readProblem({ source: 'network', error: null }), null)
  const page = { source: 'network' as const, error: null }
  assert.equal(
    readProblem(page, { found: null, readError: 'aclar_llamado_1389707_1.pdf: fetch failed (ETIMEDOUT)' }),
    'documento aclar_llamado_1389707_1.pdf: fetch failed (ETIMEDOUT)'
  )
  // Found anyway (another candidate failed): no error. Nothing failed: no error ("todavía sin acta").
  assert.equal(readProblem(page, { found: {}, readError: 'x.pdf: HTTP 500' }), null)
  assert.equal(readProblem(page, { found: null, readError: null }), null)
})
