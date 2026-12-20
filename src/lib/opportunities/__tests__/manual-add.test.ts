// Run with: npm test (ts-node + Node's built-in test runner).

import assert from 'node:assert/strict'
import test from 'node:test'
import {
  MANUAL_DAILY_LIMIT,
  MANUAL_MESSAGES,
  addManualOpportunity,
  buildManualTender,
  isMissingTenderPage,
  manualClosedMessage,
  parseArceTenderId,
  parseDetailHeading,
  type ArceReadResult,
  type ManualAddDeps,
  type ManualTenderRead,
} from '../manual-add'
import { opportunityNeedsFollowUp } from '../../award-followup/selection'
import { automaticOutcome, companyBid, itemResults, type AwardLineRow } from '../../award-followup/award'
import { isResultNews } from '../../award-followup/notices'
import { upcomingClosings } from '../../email/digest'
import type { Opportunity, OpportunityOutcome, OpportunityStatus } from '@prisma/client'

const NOW = new Date('2026-12-17T15:00:00Z')
// Stored closings are Montevideo wall time (UTC fields = wall numbers).
const FUTURE = new Date('2027-01-29T14:00:00Z')
const PAST = new Date('2026-12-10T12:00:00Z')

// --- parsing ----------------------------------------------------------------

test('parseArceTenderId: the bare number and every link shape', () => {
  assert.equal(parseArceTenderId('1395077'), '1395077')
  assert.equal(parseArceTenderId('  1395077 \n'), '1395077')
  assert.equal(parseArceTenderId('https://www.comprasestatales.gub.uy/consultas/detalle/id/1395077'), '1395077')
  assert.equal(parseArceTenderId('https://www.comprasestatales.gub.uy/consultas/detalle/id/1395077/'), '1395077')
  assert.equal(parseArceTenderId('https://www.comprasestatales.gub.uy/consultas/detalle/id/1395077?utm=x'), '1395077')
  assert.equal(parseArceTenderId('https://www.comprasestatales.gub.uy/consultas/detalle/id/1395077#items'), '1395077')
  assert.equal(parseArceTenderId('comprasestatales.gub.uy/consultas/detalle/id/1395077'), '1395077')
  assert.equal(
    parseArceTenderId('https://www.comprasestatales.gub.uy/consultas/detalle/mostrar-llamado/1/id/1395077'),
    '1395077'
  )
})

test('parseArceTenderId: rejects text, other sites and malformed ids', () => {
  assert.equal(parseArceTenderId(''), null)
  assert.equal(parseArceTenderId('hola'), null)
  assert.equal(parseArceTenderId('12'), null)
  assert.equal(parseArceTenderId('1395077abc'), null)
  assert.equal(parseArceTenderId('https://example.com/consultas/detalle/id/1395077'), null)
  assert.equal(parseArceTenderId('https://www.comprasestatales.gub.uy/consultas/detalle/id/1395077x'), null)
})

const DETAIL = `<h2>Licitación Pública 97&sol;2026&nbsp;<span class="small">Banco de Previsión Social | Banco de Previsión Social</span></h2>
<p class="buy-object">Sistema Integral de Beneficios (SIB).</p>`

test('parseDetailHeading / buildManualTender: heading, buyer and type from the detail page', () => {
  assert.deepEqual(parseDetailHeading(DETAIL), {
    heading: 'Licitación Pública 97/2026',
    organismo: 'Banco de Previsión Social',
    tenderType: 'Licitación Pública',
  })
  const tender = buildManualTender({
    tenderId: '1395077',
    html: DETAIL,
    feed: null,
    objectDescription: 'Sistema Integral de Beneficios (SIB).',
    publicationDate: null,
  })
  assert.equal(tender.opportunityId, 'arce|1395077')
  assert.equal(tender.title, 'Licitación Pública 97/2026 | Banco de Previsión Social')
  assert.equal(tender.description, 'Sistema Integral de Beneficios (SIB).')
  assert.equal(tender.url, 'https://www.comprasestatales.gub.uy/consultas/detalle/id/1395077')
})

test('isMissingTenderPage: ARCE answer for an unknown id', () => {
  assert.equal(isMissingTenderPage('<h2><span class="label">Error</span> La compra seleccionada no existe.</h2>'), true)
  assert.equal(isMissingTenderPage(DETAIL), false)
})

test('manualClosedMessage: awarded, void, closing past; open or undated is accepted', () => {
  assert.equal(manualClosedMessage('Adjudicada totalmente', FUTURE, NOW), 'Este llamado ya fue adjudicado.')
  assert.equal(manualClosedMessage('Desierta', null, NOW), 'Este llamado ya cerró: quedó desierto.')
  assert.equal(manualClosedMessage('Sin efecto', null, NOW), 'Este llamado ya cerró: quedó sin efecto.')
  assert.equal(manualClosedMessage(null, PAST, NOW), 'Este llamado ya cerró el 10/12.')
  assert.equal(manualClosedMessage(null, FUTURE, NOW), null)
  assert.equal(manualClosedMessage(null, null, NOW), null)
})

// --- the flow, against an in-memory multi-company store ---------------------

interface StoredOpp {
  id: string
  companyId: string
  opportunityId: string
  source: string
  status: OpportunityStatus
  score: number
  detectedAt: Date
  closingDate?: Date | null
  outcome?: OpportunityOutcome | null
  summary?: string
}

// 1387662 (Tenarai): three items awarded; the company (RUT 216526000014) won item 2.
const COMPANY_RUT = '216526000014'
const AWARD_1387662: AwardLineRow[] = [1, 2, 3].map((itemNumber) => ({
  itemNumber,
  articleCode: null,
  supplierName: itemNumber === 2 ? 'TENARAI S.A.' : 'OTRO PROVEEDOR S.A.',
  supplierRut: itemNumber === 2 ? COMPANY_RUT : '210000000019',
  unitPriceNoTax: 100,
  currency: 'USD',
  quantity: '1',
  variation: null,
  resolution: null,
  awardedAt: null,
}))

function openRead(tenderId: string, closingDate: Date | null = FUTURE, adjudication: string | null = null): ManualTenderRead {
  return {
    tender: buildManualTender({ tenderId, html: DETAIL, feed: null, objectDescription: 'Objeto', publicationDate: null }),
    adjudication,
    closingDate,
    items: null,
  }
}

function harness(
  options: { read?: (id: string) => ArceReadResult; score?: number; classifyThrows?: boolean; award?: AwardLineRow[] } = {}
) {
  const opps: StoredOpp[] = []
  const calls = { read: 0, classify: 0, afterCreate: 0, closedAfterCreate: 0, conditions: 0, stored: [] as string[], applied: [] as string[] }
  // Shared results of a call, stored before the opportunity exists (the order is checked).
  let resultsStoredAt: Date | null = null
  let seq = 0
  const deps: ManualAddDeps = {
    now: () => NOW,
    findExisting: async (companyId, opportunityId) => {
      const found = opps.find((o) => o.companyId === companyId && o.opportunityId === opportunityId)
      return found ? { id: found.id, source: found.source } : null
    },
    countManualToday: async (companyId) =>
      opps.filter((o) => o.companyId === companyId && o.source === 'manual' && o.detectedAt >= new Date('2026-12-17T03:00:00Z')).length,
    readTender: async (tenderId) => {
      calls.read++
      return options.read ? options.read(tenderId) : { kind: 'ok', read: openRead(tenderId) }
    },
    classify: async (_companyId, read) => {
      calls.classify++
      if (options.classifyThrows) throw new Error('sin crédito')
      return {
        result: { opportunityId: read.tender.opportunityId, score: options.score ?? 8, category: 'Software', summary: 'Resumen', recommendedPlay: 'Ángulo' },
        costUsd: 0.004,
      }
    },
    save: async (companyId, data, replaceId) => {
      if (replaceId) {
        const row = opps.find((o) => o.id === replaceId)
        assert.ok(row && row.companyId === companyId)
        Object.assign(row, { source: 'manual', status: data.status, score: data.result.score, detectedAt: NOW })
        return { id: row.id, created: true }
      }
      const clash = opps.find((o) => o.companyId === companyId && o.opportunityId === data.tender.opportunityId)
      if (clash) return { id: clash.id, created: false }
      const row: StoredOpp = {
        id: `opp-${++seq}`,
        companyId,
        opportunityId: data.tender.opportunityId,
        source: 'manual',
        status: data.status,
        score: data.result.score,
        detectedAt: NOW,
        closingDate: data.closingDate,
        outcome: null,
        summary: data.result.summary,
      }
      opps.push(row)
      return { id: row.id, created: true }
    },
    afterCreate: async (_companyId, _id, _tender, closed) => {
      calls.afterCreate++
      if (closed) calls.closedAfterCreate++
      else calls.conditions++
    },
    storeResults: async (tenderId) => {
      calls.stored.push(tenderId)
      // Stored before the opportunity is created: one second earlier than its detectedAt.
      resultsStoredAt = new Date(NOW.getTime() - 1000)
    },
    // The real decision of the follow-up (automaticOutcome), on the opportunities of the call.
    applyResults: async (tenderId) => {
      calls.applied.push(tenderId)
      const lines = options.award ?? []
      for (const o of opps.filter((x) => x.opportunityId === `arce|${tenderId}`)) {
        const outcome = automaticOutcome({
          awardStatus: lines.length > 0 ? 'ADJUDICADA_TOTAL' : null,
          results: itemResults(lines, { rut: COMPANY_RUT, legalName: 'Tenarai S.A.' }, [], null),
          bid: companyBid(o.status, null, []),
          status: o.status,
          outcomeSource: null,
        })
        if (outcome) Object.assign(o, { status: 'CERRADA', outcome })
      }
    },
    log: () => undefined,
  }
  return { deps, opps, calls, resultsStoredAt: () => resultsStoredAt }
}

test('flow: creates a NUEVA manual opportunity with the AI score', async () => {
  const h = harness({ score: 8 })
  const out = await addManualOpportunity('A', '1395077', 7, h.deps)
  assert.equal(out.kind, 'created')
  assert.equal(h.opps.length, 1)
  assert.deepEqual(
    { source: h.opps[0].source, status: h.opps[0].status, score: h.opps[0].score },
    { source: 'manual', status: 'NUEVA', score: 8 }
  )
  assert.equal(h.calls.afterCreate, 1)
})

test('flow: a low score still creates it, manual, flagged below the threshold', async () => {
  const h = harness({ score: 2 })
  const out = await addManualOpportunity('A', 'https://www.comprasestatales.gub.uy/consultas/detalle/id/1395077/', 7, h.deps)
  assert.equal(out.kind, 'created')
  assert.ok(out.kind === 'created' && out.belowThreshold && out.score === 2)
  assert.equal(h.opps[0].source, 'manual')
})

test('flow: a duplicate returns the existing one without reading ARCE or calling the AI', async () => {
  const h = harness()
  const first = await addManualOpportunity('A', '1395077', 7, h.deps)
  const again = await addManualOpportunity('A', 'https://www.comprasestatales.gub.uy/consultas/detalle/id/1395077', 7, h.deps)
  assert.equal(again.kind, 'existing')
  assert.ok(first.kind === 'created' && again.kind === 'existing' && again.opportunityId === first.opportunityId)
  assert.equal(again.kind === 'existing' && again.message, MANUAL_MESSAGES.existing)
  assert.equal(h.opps.length, 1)
  assert.deepEqual([h.calls.read, h.calls.classify], [1, 1])
})

test('flow: a call the criba already found counts as followed', async () => {
  const h = harness()
  h.opps.push({ id: 'p1', companyId: 'A', opportunityId: 'arce|1395077', source: 'pipeline', status: 'PROCESANDO', score: 9, detectedAt: NOW })
  const out = await addManualOpportunity('A', '1395077', 7, h.deps)
  assert.deepEqual(out, { kind: 'existing', opportunityId: 'p1', message: MANUAL_MESSAGES.existing })
})

test('flow: an onboarding calibration mark of the same call becomes the manual opportunity', async () => {
  const h = harness()
  h.opps.push({ id: 'o1', companyId: 'A', opportunityId: 'arce|1395077', source: 'onboarding', status: 'DESESTIMADA', score: 0, detectedAt: PAST })
  const out = await addManualOpportunity('A', '1395077', 7, h.deps)
  assert.equal(out.kind, 'created')
  assert.deepEqual([h.opps.length, h.opps[0].source, h.opps[0].status], [1, 'manual', 'NUEVA'])
})

test('OPP-MANUAL2: a closed call is not refused: it says so and offers to add it, creating nothing yet', async () => {
  for (const [read, message] of [
    [openRead('1200000', null, 'Adjudicada totalmente'), 'Este llamado ya fue adjudicado.'],
    [openRead('1200001', PAST), 'Este llamado ya cerró el 10/12.'],
    [openRead('1200002', null, 'Desierta'), 'Este llamado ya cerró: quedó desierto.'],
    [openRead('1200003', null, 'Sin efecto'), 'Este llamado ya cerró: quedó sin efecto.'],
  ] as const) {
    const h = harness({ read: () => ({ kind: 'ok', read }) })
    const out = await addManualOpportunity('A', read.tender.tenderId, 7, h.deps)
    assert.deepEqual(out, { kind: 'closed', message, addAnyway: MANUAL_MESSAGES.addAnyway })
    assert.equal(MANUAL_MESSAGES.addAnyway, 'Podés agregarlo igual para subir el reporte de ofertas o ver tu resultado.')
    assert.deepEqual([h.opps.length, h.calls.classify, h.calls.stored.length], [0, 0, 0])
  }
})

test('OPP-MANUAL2: awarded call (1387662) with "Sí": the result, no AI, manual badge source', async () => {
  const read = openRead('1387662', PAST, 'Adjudicada totalmente')
  const h = harness({ read: () => ({ kind: 'ok', read }), award: AWARD_1387662 })
  const out = await addManualOpportunity('A', '1387662', 7, h.deps, { closedAnswer: 'BID' })
  assert.equal(out.kind, 'created')
  assert.equal(h.calls.classify, 0) // no AI relevance analysis
  assert.deepEqual([h.opps.length, h.opps[0].source, h.opps[0].score], [1, 'manual', 0])
  assert.equal(h.opps[0].summary, MANUAL_MESSAGES.closedSummary)
  // Saved OFERTADA, then the adjudication decided it: item 2 won → CERRADA / GANADA.
  assert.deepEqual([h.opps[0].status, h.opps[0].outcome], ['CERRADA', 'GANADA'])
  // Results stored before the opportunity existed, then applied; no pliego AI conditions queued.
  assert.deepEqual([h.calls.stored, h.calls.applied], [['1387662'], ['1387662']])
  assert.deepEqual([h.calls.closedAfterCreate, h.calls.conditions], [1, 0])
})

test('OPP-MANUAL2: closed with "Sí" and no adjudication published yet: OFERTADA, no AI', async () => {
  const read = openRead('1200001', PAST)
  const h = harness({ read: () => ({ kind: 'ok', read }) })
  const out = await addManualOpportunity('A', '1200001', 7, h.deps, { closedAnswer: 'BID' })
  assert.equal(out.kind, 'created')
  assert.deepEqual([h.opps[0].status, h.opps[0].outcome ?? null, h.calls.classify], ['OFERTADA', null, 0])
  // Nothing published to store: the daily follow-up takes it from here.
  assert.deepEqual(h.calls.stored, [])
})

test('OPP-MANUAL2: closed with "No": kept as a reference (CERRADA, no outcome), even when awarded', async () => {
  for (const read of [openRead('1200001', PAST), openRead('1387662', PAST, 'Adjudicada totalmente')]) {
    const h = harness({ read: () => ({ kind: 'ok', read }), award: AWARD_1387662 })
    const out = await addManualOpportunity('A', read.tender.tenderId, 7, h.deps, { closedAnswer: 'NO_BID' })
    assert.equal(out.kind, 'created')
    assert.deepEqual([h.opps[0].status, h.opps[0].outcome ?? null, h.calls.classify], ['CERRADA', null, 0])
  }
})

test('OPP-MANUAL2: a closed call added by hand is not in the digest', async () => {
  const read = openRead('1387662', PAST, 'Adjudicada totalmente')
  const h = harness({ read: () => ({ kind: 'ok', read }), award: AWARD_1387662 })
  await addManualOpportunity('A', '1387662', 7, h.deps, { closedAnswer: 'BID' })
  const opp = { id: h.opps[0].id, closingDate: PAST } as Opportunity
  // Not in "Próximos cierres" (closed), never "Relevante" (source manual: prepareDigest).
  assert.deepEqual(upcomingClosings([opp], new Set(), NOW), [])
  // Its results were stored before it was followed: not news for "Resultados".
  const storedAt = h.resultsStoredAt()
  assert.ok(storedAt)
  assert.equal(isResultNews(storedAt, h.opps[0].detectedAt), false)
  // A result found after the company followed the call still is.
  assert.equal(isResultNews(new Date(NOW.getTime() + 60_000), h.opps[0].detectedAt), true)
})

test('OPP-MANUAL2: closed additions count toward the daily limit', async () => {
  const h = harness({ read: (id) => ({ kind: 'ok', read: openRead(id, PAST) }) })
  for (let i = 0; i < MANUAL_DAILY_LIMIT; i++) {
    assert.equal((await addManualOpportunity('A', String(1400000 + i), 7, h.deps, { closedAnswer: 'NO_BID' })).kind, 'created')
  }
  const over = await addManualOpportunity('A', '1500000', 7, h.deps, { closedAnswer: 'BID' })
  assert.deepEqual(over, { kind: 'rejected', reason: 'limit', message: MANUAL_MESSAGES.limit })
})

test('OPP-MANUAL2: an open call is unchanged (AI analysis, NUEVA, conditions queued) even with an answer sent', async () => {
  const h = harness({ score: 8 })
  const out = await addManualOpportunity('A', '1395077', 7, h.deps, { closedAnswer: 'BID' })
  assert.equal(out.kind, 'created')
  assert.deepEqual([h.opps[0].status, h.opps[0].score, h.calls.classify, h.calls.conditions], ['NUEVA', 8, 1, 1])
  assert.deepEqual([h.calls.stored, h.calls.applied], [[], []])
})

test('flow: ARCE down, unknown id, AI down and bad input create nothing', async () => {
  const down = harness({ read: () => ({ kind: 'unavailable', error: 'timeout' }) })
  assert.deepEqual(await addManualOpportunity('A', '1395077', 7, down.deps), {
    kind: 'rejected',
    reason: 'arce_down',
    message: 'No pudimos leer ARCE ahora, probá en unos minutos.',
  })
  const missing = harness({ read: () => ({ kind: 'not_found' }) })
  assert.equal((await addManualOpportunity('A', '9999999', 7, missing.deps)).kind, 'rejected')
  const ai = harness({ classifyThrows: true })
  const aiOut = await addManualOpportunity('A', '1395077', 7, ai.deps)
  assert.ok(aiOut.kind === 'rejected' && aiOut.reason === 'ai_failed')
  const bad = harness()
  const badOut = await addManualOpportunity('A', 'hola', 7, bad.deps)
  assert.ok(badOut.kind === 'rejected' && badOut.reason === 'invalid')
  for (const h of [down, missing, ai, bad]) assert.equal(h.opps.length, 0)
  assert.equal(bad.calls.read, 0)
})

test('flow: daily limit of 20 per company, with a clear message; other companies unaffected', async () => {
  const h = harness()
  for (let i = 0; i < MANUAL_DAILY_LIMIT; i++) {
    assert.equal((await addManualOpportunity('A', String(1400000 + i), 7, h.deps)).kind, 'created')
  }
  const over = await addManualOpportunity('A', '1500000', 7, h.deps)
  assert.deepEqual(over, { kind: 'rejected', reason: 'limit', message: MANUAL_MESSAGES.limit })
  assert.match(MANUAL_MESSAGES.limit, /20 llamados/)
  // A duplicate is still answered at the limit (it is not an addition).
  assert.equal((await addManualOpportunity('A', '1400000', 7, h.deps)).kind, 'existing')
  // Yesterday's additions do not count.
  for (const o of h.opps) o.detectedAt = new Date('2026-12-16T12:00:00Z')
  assert.equal((await addManualOpportunity('A', '1500000', 7, h.deps)).kind, 'created')
  // Another company has its own quota.
  assert.equal((await addManualOpportunity('B', '1600000', 7, h.deps)).kind, 'created')
})

test('tenant isolation: two companies can each add the same call; neither sees the other', async () => {
  const h = harness()
  const a = await addManualOpportunity('A', '1395077', 7, h.deps)
  const b = await addManualOpportunity('B', '1395077', 7, h.deps)
  assert.equal(a.kind, 'created')
  assert.equal(b.kind, 'created')
  assert.ok(a.kind === 'created' && b.kind === 'created' && a.opportunityId !== b.opportunityId)
  assert.deepEqual(h.opps.map((o) => o.companyId).sort(), ['A', 'B'])
  // A's re-add finds only A's record, never B's.
  const againA = await addManualOpportunity('A', '1395077', 7, h.deps)
  assert.ok(againA.kind === 'existing' && a.kind === 'created' && againA.opportunityId === a.opportunityId)
})

test('award follow-up: a manual addition is worked even while NUEVA (not once dismissed)', () => {
  assert.equal(opportunityNeedsFollowUp({ status: 'NUEVA', quoteLines: 0, requirementChecks: 0, source: 'manual' }), true)
  assert.equal(opportunityNeedsFollowUp({ status: 'NUEVA', quoteLines: 0, requirementChecks: 0, source: 'pipeline' }), false)
  assert.equal(opportunityNeedsFollowUp({ status: 'DESESTIMADA', quoteLines: 0, requirementChecks: 0, source: 'manual' }), false)
})
