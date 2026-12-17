// Run with: npm test (ts-node + Node's built-in test runner).

import assert from 'node:assert/strict'
import test from 'node:test'
import type { NormalizedTender } from '../normalizer'
import { closingFacts, splitClosed } from '../closed-filter'
import { screenTenders } from '../screen'
import { pipelineFunnelLine } from '../funnel-log'

const NOW = new Date('2026-12-17T15:00:00Z')
const DAY = 24 * 60 * 60 * 1000

function tender(id: string, description: string, publishedDaysAgo = 1): NormalizedTender {
  return {
    tenderId: id,
    opportunityId: `arce|${id}`,
    title: `Compra Directa ${id}/2026 - OSE | Compras`,
    description,
    url: `https://www.comprasestatales.gub.uy/consultas/detalle/id/${id}`,
    publicationDate: new Date(NOW.getTime() - publishedDaysAgo * DAY),
    organismo: 'OSE',
    tenderType: 'Compra Directa',
    source: 'ARCE',
  }
}

const page = (body: string) => `<html><body><h2>Compra Directa <span class="small">OSE</span></h2><div>${body}</div></body></html>`
const fresh = (body: string) => ({ awardStatus: null, detailHtml: page(body), htmlFetchedAt: new Date(NOW.getTime() - 60 * 60 * 1000) })

const COMPANY = { relevantKeywords: ['pan', 'bizcochos'], excludedKeywords: [], excludedProducts: [], catalogArticleIds: [] }

test('an awarded call that fails the keyword never reaches the triage; an open one does', () => {
  const awarded = tender('1385873', 'Suministro de válvulas')
  const open = tender('1399001', 'Suministro de válvulas')
  const facts = new Map([[awarded.tenderId, closingFacts(fresh('Estado: Adjudicada totalmente'), NOW)]])
  const result = screenTenders({ tenders: [awarded, open], company: COMPANY, closingFacts: facts, matchData: new Map(), now: NOW })
  assert.deepEqual(result.closed.map((c) => [c.tender.tenderId, c.reason]), [['1385873', 'adjudicada']])
  assert.deepEqual(result.triageEligible.map((t) => t.tenderId), ['1399001'])
  assert.ok(!result.keywordRejected.some((r) => r.tender.tenderId === '1385873'))
})

test('the follow-up award status alone marks it closed (BSE CP 18/2026 case)', () => {
  const t = tender('1382633', 'Pan y bizcochos')
  const facts = new Map([[t.tenderId, closingFacts({ awardStatus: 'ADJUDICADA_TOTAL', detailHtml: null, htmlFetchedAt: null }, NOW)]])
  const result = screenTenders({ tenders: [t], company: COMPANY, closingFacts: facts, matchData: new Map(), now: NOW })
  assert.equal(result.closed.length, 1)
  assert.equal(result.keywordPassed.length, 0)
})

test('closing past per the RSS text is closed; no ficha and no date is NOT dropped (second barrier decides)', () => {
  const rssClosed = tender('1', 'Pan. Recepción de ofertas hasta: 01/12/2026 10:00hs')
  const unknownOld = tender('2', 'Pan para hogares', 40)
  const { open, closed } = splitClosed([rssClosed, unknownOld], new Map(), NOW)
  assert.deepEqual(closed.map((c) => [c.tender.tenderId, c.reason]), [['1', 'vencida']])
  assert.deepEqual(open.map((t) => t.tenderId), ['2'])
})

test('a fresh ficha without dates, published > 21 days ago, is closed; a stale ficha says nothing about dates', () => {
  const old = tender('3', 'Pan para hogares', 40)
  const freshFacts = closingFacts(fresh('Pliego de condiciones.'), NOW)
  assert.equal(splitClosed([old], new Map([['3', freshFacts]]), NOW).closed[0]?.reason, 'sin_fecha_antigua')
  const stale = closingFacts({ awardStatus: null, detailHtml: page('Pliego de condiciones.'), htmlFetchedAt: new Date(NOW.getTime() - 3 * DAY) }, NOW)
  assert.equal(stale.freshDetail, false)
  assert.equal(splitClosed([old], new Map([['3', stale]]), NOW).closed.length, 0)
})

test('exclusions run before keywords; known calls do not go to the triage', () => {
  const excluded = tender('4', 'Pan rallado')
  const known = tender('5', 'Suministro de válvulas')
  const passes = tender('6', 'Pan y bizcochos')
  const result = screenTenders({
    tenders: [excluded, known, passes],
    company: { ...COMPANY, excludedKeywords: ['pan rallado'] },
    closingFacts: new Map(),
    matchData: new Map(),
    knownOpportunityIds: new Set(['arce|5']),
    now: NOW,
  })
  assert.deepEqual(result.excluded.map((e) => e.tender.tenderId), ['4'])
  assert.deepEqual(result.keywordPassed.map((t) => t.tenderId), ['6'])
  assert.deepEqual(result.triageEligible, [])
})

test('funnel line in the new order', () => {
  const line = pipelineFunnelLine({
    company: 'Malu panadería',
    raw: 612,
    afterDate: 478,
    closed: 21,
    excluded: 9,
    keyword: 14,
    triage: 3,
    stageGate: 15,
    existing: 6,
    closedPreAi: 1,
    promoted: 0,
    newTenders: 9,
    toAi: 8,
    saved: 4,
  })
  assert.equal(
    line,
    '[CRIBAL][PIPELINE] empresa=Malu panadería crudos=612 fecha=478 cerrados=21 exclusiones=9 keyword=14 triage=+3 etapa=15 ya_existentes=6 cerrados_pre_ia=1 skipped_closed_before_ai=22 promovidas=0 nuevas=9 a_ia=8 guardadas=4'
  )
})
