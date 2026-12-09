// Run with: npm test (ts-node + Node's built-in test runner).

import assert from 'node:assert/strict'
import test from 'node:test'
import { buildItemMarkets, pickLeads, type AwardLead } from '../../scraper/market-intelligence'
import { jobState, readMarketDoc, runningDoc, STALE_JOB_MS } from '../analysis-doc'
import type { MarketLine } from '../award-matching'
import type { TenderItem } from '../../scraper/arce-parser'

const leads = (prefix: string, n: number): AwardLead[] =>
  Array.from({ length: n }, (_, i) => ({ tenderId: `${prefix}${i}`, url: `u${prefix}${i}`, feedTitle: '' }))

test('leads: at most 10 per article code and 40 in total, newest first per feed', () => {
  const feeds = ['a', 'b', 'c', 'd', 'e'].map((code) => ({ code, leads: leads(code, 15) }))
  const picked = pickLeads(feeds, 'own')
  assert.equal(picked.length, 40)
  assert.deepEqual(picked.slice(0, 10).map((l) => l.tenderId), leads('a', 10).map((l) => l.tenderId))
  assert.equal(picked.filter((l) => l.tenderId.startsWith('e')).length, 0) // the 5th code got nothing left
})

test('leads: the opportunity\'s own tender is never a comparable; awards shared by codes count once', () => {
  const feeds = [
    { code: '1', leads: [{ tenderId: '1380406', url: '', feedTitle: '' }, ...leads('x', 3)] },
    { code: '2', leads: [...leads('x', 2), ...leads('y', 2)] },
  ]
  const picked = pickLeads(feeds, '1380406')
  assert.deepEqual(picked.map((l) => l.tenderId), ['x0', 'x1', 'x2', 'y0', 'y1'])
})

test('per-item markets: groups and references per tender item', () => {
  const base = {
    itemNumber: 1,
    articleCode: '17384',
    name: 'AA',
    characteristics: { Potencia: '18000 BTU / H' },
    variation: null,
    mipyme: null,
    supplier: { name: 'S', rut: null },
    quantity: 1,
    unit: 'UNIDAD',
    totalWithTax: null,
    currency: 'UYU',
    kind: 'article' as const,
    awardId: 'A',
    url: '',
    organismo: null,
  }
  const lines: MarketLine[] = [
    { ...base, unitPriceNoTax: 100, date: '2026-01-01T00:00:00.000Z' },
    { ...base, unitPriceNoTax: 200, date: '2026-02-01T00:00:00.000Z' },
    { ...base, unitPriceNoTax: 90, date: '2026-03-01T00:00:00.000Z', characteristics: { Potencia: '9000 BTU / H' } },
  ]
  const items: TenderItem[] = [
    { itemNumber: 1, name: 'AA', articleCode: '17384', quantity: '7,00 UNIDAD', unit: 'UNIDAD', characteristics: { Potencia: '18000 BTU / H' }, currency: 'UYU' },
    { itemNumber: 2, name: 'OTRO', articleCode: '999', quantity: null, unit: null },
  ]
  const [first, second] = buildItemMarkets(items, lines)
  assert.deepEqual(first.exact.map((l) => l.unitPriceNoTax), [200, 100])
  assert.equal(first.reference?.median, 150)
  assert.deepEqual(first.reference?.last, { date: '2026-02-01T00:00:00.000Z', price: 200 })
  assert.equal(first.sameArticleReference?.median, 90)
  assert.equal(second.reference, null)
  assert.equal(second.exact.length + second.sameArticle.length + second.excluded.length, 0)
})

test('job document: versioned, the old array shape is not v2, stale running jobs are interrupted', () => {
  const now = new Date('2026-12-09T12:00:00Z')
  const doc = runningDoc(now)
  assert.equal(readMarketDoc(doc), doc)
  assert.equal(readMarketDoc([{ tenderId: '1' }]), null) // v1 analysis
  assert.equal(readMarketDoc(null), null)
  assert.equal(jobState(doc, new Date(now.getTime() + 60_000)), 'running')
  assert.equal(jobState(doc, new Date(now.getTime() + STALE_JOB_MS + 1)), 'interrupted')
  assert.equal(jobState({ ...doc, status: 'done' }, new Date(now.getTime() + STALE_JOB_MS * 10)), 'done')
  assert.equal(jobState({ ...doc, status: 'error' }, now), 'error')
})
