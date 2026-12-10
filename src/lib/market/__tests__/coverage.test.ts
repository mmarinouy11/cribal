// Run with: npm test (ts-node + Node's built-in test runner).

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import type { TenderItem } from '@/lib/scraper/arce-parser'
import type { ItemMarket } from '../analysis-doc'
import { articleJobState, readMarketDoc, runningDoc, STALE_JOB_MS } from '../analysis-doc'
import type { MarketLine } from '../award-matching'
import { analysisSummaryLine, itemCoverageMessage, itemCoverageText } from '../coverage'
import { marketProgressText } from '../panel-mode'

const items = JSON.parse(readFileSync(join(__dirname, 'fixtures', 'cm-7-2026-items.json'), 'utf8')) as TenderItem[]
const block = JSON.parse(readFileSync(join(__dirname, 'fixtures', '7044-18000-btu.json'), 'utf8')) as MarketLine[]
const anafe = items[0] // ANAFE A GAS, 26601

const market = (exact: MarketLine[], sameArticle: MarketLine[] = []): ItemMarket => ({
  item: anafe,
  exact,
  sameArticle,
  excluded: [],
  reference: null,
  sameArticleReference: null,
})

test('item messages tell the truth: no awards in ARCE / did not fit / none meets the conditions', () => {
  const empty = market([])
  assert.equal(
    itemCoverageText(itemCoverageMessage(empty, { codes: { '26601': { feed: 0, analysed: 0 } } })),
    'ARCE no tiene adjudicaciones recientes de este artículo.'
  )
  assert.deepEqual(itemCoverageMessage(empty, { codes: { '26601': { feed: 14, analysed: 0 } } }), {
    kind: 'not-analysed',
    available: 14,
  })
  assert.equal(
    itemCoverageText({ kind: 'not-analysed', available: 14 }),
    'Hay 14 adjudicaciones de este artículo que no entraron en este análisis.'
  )
  const noneMeet = market([], [block[0], block[1]])
  assert.equal(
    itemCoverageText(itemCoverageMessage(noneMeet, { codes: { '26601': { feed: 9, analysed: 3 } } })),
    'Ninguna de las 3 adjudicaciones analizadas cumple las condiciones de este ítem.'
  )
  // With comparable prices there is nothing to explain; old (v2) documents keep the generic text.
  assert.equal(itemCoverageMessage(market([block[0]]), { codes: { '26601': { feed: 9, analysed: 3 } } }).kind, 'ok')
  assert.equal(
    itemCoverageText(itemCoverageMessage(empty, {})),
    'No encontramos adjudicaciones recientes de este artículo.'
  )
})

test('summary line: "X adjudicaciones analizadas de Y disponibles · Z artículos sin datos"', () => {
  const codes = {
    a: { feed: 12, analysed: 10 },
    b: { feed: 0, analysed: 0 },
    c: { feed: 5, analysed: 0 },
    d: { feed: 3, analysed: 3 },
  }
  assert.equal(
    analysisSummaryLine({ awardsAnalysed: 13, awardsAvailable: 20, codes }),
    '13 adjudicaciones analizadas de 20 disponibles · 2 artículos sin datos'
  )
  assert.equal(analysisSummaryLine({ awardsAnalysed: 40 }), '40 adjudicaciones recientes analizadas')
})

test('progress: "Analizando adjudicaciones: 57 de 120 · 18 de 31 artículos"', () => {
  assert.equal(
    marketProgressText({ done: 57, total: 120, codesDone: 18, codesTotal: 31 }),
    'Analizando adjudicaciones: 57 de 120 · 18 de 31 artículos'
  )
  assert.equal(marketProgressText({ done: 3, total: 10 }), 'Analizando adjudicaciones: 3 de 10')
  assert.equal(marketProgressText({ done: 0, total: 0 }), '')
})

test('documents: v3 is written, v2 is still read; article jobs go stale like the main job', () => {
  const doc = runningDoc(new Date('2026-12-10T12:00:00Z'))
  assert.equal(doc.version, 3)
  assert.ok(readMarketDoc({ ...doc, version: 2 }))
  assert.ok(readMarketDoc(doc))
  assert.equal(readMarketDoc({ ...doc, version: 1 }), null)
  const now = new Date('2026-12-10T12:10:00Z')
  const fresh = {
    status: 'running' as const,
    startedAt: '',
    heartbeatAt: new Date(now.getTime() - 1000).toISOString(),
    error: null,
  }
  assert.equal(articleJobState(fresh, now), 'running')
  assert.equal(
    articleJobState({ ...fresh, heartbeatAt: new Date(now.getTime() - STALE_JOB_MS - 1).toISOString() }, now),
    'error'
  )
  assert.equal(articleJobState(undefined, now), null)
})

test('"Analizar este artículo" adds to the analysis without touching the other items', async () => {
  const { mergeArticleAnalysis } = await import('../../scraper/market-intelligence')
  const aspiradora = items[1] // 4477, already analysed
  const kept: ItemMarket = { ...market([]), item: aspiradora, exact: [{ ...block[1], articleCode: '4477', awardId: 'OLD' }] }
  const doc = {
    ...runningDoc(new Date('2026-12-10T12:00:00Z')),
    status: 'done' as const,
    items: [market([]), kept],
    awardsAnalysed: 40,
    codes: { '26601': { feed: 14, analysed: 0 }, '4477': { feed: 3, analysed: 3 } },
    articleJobs: { '26601': { status: 'running' as const, startedAt: '', heartbeatAt: '', error: null } },
  }
  const feed = ['N1', 'N2', 'N3'].map((id) => ({ tenderId: id, url: '', feedTitle: '' }))
  const newLine = (id: string): MarketLine => ({
    ...block[1],
    articleCode: '26601',
    name: 'ANAFE A GAS',
    characteristics: { 'Numero de hornallas': '2', Garantia: '12 MES' },
    awardId: id,
  })
  mergeArticleAnalysis(doc, {
    code: '26601',
    feed,
    lines: [newLine('N1'), newLine('N2')],
    analysedIds: new Set(['N1', 'N2']),
    ownTenderId: 'own',
  })
  assert.deepEqual(doc.items[0].exact.map((l) => l.awardId), ['N1', 'N2'])
  assert.equal(doc.items[1], kept) // untouched
  assert.deepEqual(doc.codes['26601'], { feed: 3, analysed: 2 })
  assert.deepEqual(doc.codes['4477'], { feed: 3, analysed: 3 })
  assert.equal(doc.awardsAnalysed, 42)
  assert.deepEqual(doc.articleJobs, {})
})

test('a feed that could not be read is not "ARCE no tiene"', () => {
  const msg = itemCoverageMessage(market([]), { codes: { '26601': { feed: 0, analysed: 0, feedError: true } } })
  assert.deepEqual(msg, { kind: 'feed-error' })
  assert.equal(itemCoverageText(msg), 'No pudimos leer las adjudicaciones de este artículo en ARCE.')
})
