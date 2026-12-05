// Run with: npm test (ts-node + Node's built-in test runner).
//
// Randomized (seeded) invariants of the consolidated view: for any data and any
// sub-filter, the tabs partition the distinct tenders and every tablero card
// equals the size of the list it links to.

import assert from 'node:assert/strict'
import test from 'node:test'
import { OpportunityStatus } from '@prisma/client'
import {
  allOf,
  consolidatedKpis,
  consolidatedListing,
  groupByTender,
  groupsInTab,
  rowFilters,
  type RowPredicate,
  type TenderRow,
} from '../consolidated'

const NOW = new Date('2026-12-04T15:00:00Z')
const DAY = 24 * 60 * 60 * 1000

// Small deterministic PRNG (mulberry32).
function rng(seed: number) {
  let a = seed
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const STATUSES = Object.values(OpportunityStatus)
const COMPANIES = ['c1', 'c2', 'c3', 'c4', 'c5', 'c6']

function dataset(seed: number): TenderRow[] {
  const r = rng(seed)
  const pick = <T>(xs: readonly T[]) => xs[Math.floor(r() * xs.length)]
  const rows: TenderRow[] = []
  let id = 0
  for (let t = 0; t < 40; t++) {
    // Each tender exists in 1–4 distinct companies.
    const companies = [...COMPANIES].sort(() => r() - 0.5).slice(0, 1 + Math.floor(r() * 4))
    const closing = r() < 0.1 ? null : new Date(NOW.getTime() + Math.round((r() * 40 - 15) * DAY))
    for (const companyId of companies) {
      rows.push({
        id: `o${id++}`,
        opportunityId: `T${t}`,
        companyId,
        status: pick(STATUSES),
        closingDate: closing,
        createdAt: new Date(NOW.getTime() - Math.round(r() * 20 * DAY)),
        score: Math.floor(r() * 11),
        category: pick(['NUCLEO', 'ADYACENTE', null]),
      })
    }
  }
  return rows
}

const FILTERS: [string, RowPredicate][] = [
  ['none', () => true],
  ['nuevas', rowFilters.newThisWeek(NOW)],
  ['score≥8', rowFilters.minScore(8)],
  ['cierran', rowFilters.closingThisWeek(NOW)],
  ['estado PROCESANDO', rowFilters.status(OpportunityStatus.PROCESANDO)],
  ['categoría', rowFilters.category('ADYACENTE')],
  ['empresa c3', rowFilters.company('c3')],
  ['empresa c2 + score≥6', allOf(rowFilters.company('c2'), rowFilters.minScore(6))],
]

test('for any data and filter: activas + cerradas + desestimadas = todas (distinct tenders)', () => {
  for (let seed = 1; seed <= 25; seed++) {
    const groups = groupByTender(dataset(seed), NOW)
    for (const [name, filter] of FILTERS) {
      const n = (tab: 'activas' | 'cerradas' | 'desestimadas' | 'todas') => groupsInTab(groups, tab, NOW, filter).length
      assert.equal(n('activas') + n('cerradas') + n('desestimadas'), n('todas'), `seed ${seed}, filter ${name}`)
      // Distinct: no tender appears twice, in one tab or across tabs.
      const keys = (['activas', 'cerradas', 'desestimadas'] as const).flatMap((t) =>
        groupsInTab(groups, t, NOW, filter).map((g) => g.key)
      )
      assert.equal(new Set(keys).size, keys.length, `seed ${seed}, filter ${name}`)
    }
  }
})

test('for any data: each tablero card = the total of the list it links to', () => {
  for (let seed = 1; seed <= 25; seed++) {
    const rows = dataset(seed)
    const kpis = consolidatedKpis(rows, NOW)
    const list = (filter?: RowPredicate) =>
      consolidatedListing(rows, { tab: 'activas', now: NOW, orden: 'cierre', page: 1, pageSize: 20, filter }).total
    assert.equal(kpis.active, list(), `seed ${seed} activas`)
    assert.equal(kpis.newThisWeek, list(rowFilters.newThisWeek(NOW)), `seed ${seed} nuevas`)
    assert.equal(kpis.highlyRelevant, list(rowFilters.minScore(8)), `seed ${seed} relevantes`)
    assert.equal(kpis.closingThisWeek, list(rowFilters.closingThisWeek(NOW)), `seed ${seed} cierran`)
  }
})

test('for any data: tab badges are consistent with each tab listing; pages cover the list once', () => {
  for (let seed = 1; seed <= 10; seed++) {
    const rows = dataset(seed)
    for (const tab of ['activas', 'cerradas', 'desestimadas', 'todas'] as const) {
      const first = consolidatedListing(rows, { tab, now: NOW, orden: 'recientes', page: 1, pageSize: 7 })
      assert.equal(first.counts[tab], first.total, `seed ${seed} ${tab}`)
      const seen: string[] = []
      for (let page = 1; page <= Math.ceil(first.total / 7); page++) {
        seen.push(
          ...consolidatedListing(rows, { tab, now: NOW, orden: 'recientes', page, pageSize: 7 }).pageGroups.map(
            (g) => g.key
          )
        )
      }
      assert.equal(seen.length, first.total)
      assert.equal(new Set(seen).size, first.total)
    }
  }
})
