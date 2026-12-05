// Run with: npm test (ts-node + Node's built-in test runner).

import assert from 'node:assert/strict'
import test from 'node:test'
import { OpportunityStatus } from '@prisma/client'
import {
  consolidatedKpis,
  consolidatedListing,
  groupByTender,
  groupsInTab,
  rowFilters,
  rowTab,
  sortGroups,
  type TenderRow,
} from '../consolidated'

const NOW = new Date('2026-12-04T15:00:00Z')
const DAY = 24 * 60 * 60 * 1000
const days = (n: number) => new Date(NOW.getTime() + n * DAY)

let seq = 0
function row(opportunityId: string, companyId: string, over: Partial<TenderRow> = {}): TenderRow {
  seq++
  return {
    id: `o${seq}`,
    opportunityId,
    companyId,
    status: OpportunityStatus.NUEVA,
    closingDate: days(20),
    createdAt: days(-30),
    score: 6,
    category: 'NUCLEO',
    ...over,
  }
}

// Three companies; "T1" is the same ARCE tender for all three.
const rows: TenderRow[] = [
  row('T1', 'A', { score: 9, createdAt: days(-2) }),
  row('T1', 'B', { status: OpportunityStatus.DESESTIMADA }),
  row('T1', 'C', {
    status: OpportunityStatus.PROCESANDO,
    closingDate: days(3),
  }),
  row('T2', 'A', { closingDate: days(-1) }), // auto-closed
  row('T2', 'B', { status: OpportunityStatus.DESESTIMADA }),
  row('T3', 'B', { status: OpportunityStatus.DESESTIMADA }),
  row('T4', 'C', { status: OpportunityStatus.OFERTADA, closingDate: days(-5) }), // OFERTADA stays active
  row('T5', 'A', { status: OpportunityStatus.CERRADA, closingDate: days(-40) }),
  row('T6', 'C', { closingDate: days(5), createdAt: days(-1), score: 8 }),
]

test('grouping by tender: one group per ARCE id, one row (badge) per company', () => {
  const groups = groupByTender(rows, NOW)
  assert.deepEqual(
    groups.map((g) => g.key),
    ['T1', 'T2', 'T3', 'T4', 'T5', 'T6']
  )
  assert.deepEqual(
    groups[0].rows.map((r) => r.companyId),
    ['A', 'B', 'C']
  )
})

test('a tender takes its most alive tab: activas > cerradas > desestimadas', () => {
  const tabs = Object.fromEntries(groupByTender(rows, NOW).map((g) => [g.key, g.tab]))
  assert.deepEqual(tabs, {
    T1: 'activas',
    T2: 'cerradas',
    T3: 'desestimadas',
    T4: 'activas',
    T5: 'cerradas',
    T6: 'activas',
  })
  assert.equal(rowTab(rows[3], NOW), 'cerradas')
})

test('tabs partition the tenders: activas + cerradas + desestimadas = todas (distinct)', () => {
  const groups = groupByTender(rows, NOW)
  const count = (tab: 'activas' | 'cerradas' | 'desestimadas' | 'todas') =>
    groupsInTab(groups, tab, NOW).length
  assert.equal(count('todas'), 6)
  assert.equal(count('activas') + count('cerradas') + count('desestimadas'), count('todas'))
  // With a company filter the partition still holds.
  const onlyB = rowFilters.company('B')
  const c = (tab: 'activas' | 'cerradas' | 'desestimadas' | 'todas') =>
    groupsInTab(groups, tab, NOW, onlyB).length
  assert.equal(c('todas'), 3) // T1, T2, T3 have a row of B
  assert.equal(c('activas') + c('cerradas') + c('desestimadas'), c('todas'))
  // Filtered to B, the shared T1 is B's view: dismissed, with B's badge only.
  const t1 = groupsInTab(groups, 'desestimadas', NOW, onlyB).find((g) => g.key === 'T1')
  assert.deepEqual(
    t1?.rows.map((r) => r.companyId),
    ['B']
  )
  // Any sub-filter keeps the partition.
  for (const p of [
    rowFilters.newThisWeek(NOW),
    rowFilters.minScore(8),
    rowFilters.closingThisWeek(NOW),
    rowFilters.company('C'),
  ]) {
    const n = (tab: 'activas' | 'cerradas' | 'desestimadas' | 'todas') =>
      groupsInTab(groups, tab, NOW, p).length
    assert.equal(n('activas') + n('cerradas') + n('desestimadas'), n('todas'))
  }
})

test('KPI cards = the distinct size of the list they link to', () => {
  const groups = groupByTender(rows, NOW)
  const kpis = consolidatedKpis(rows, NOW)
  assert.deepEqual(kpis, {
    active: 3,
    newThisWeek: 2,
    highlyRelevant: 2,
    closingThisWeek: 2,
  })
  assert.equal(kpis.active, groupsInTab(groups, 'activas', NOW).length)
  assert.equal(kpis.newThisWeek, groupsInTab(groups, 'activas', NOW, rowFilters.newThisWeek(NOW)).length)
  assert.equal(kpis.highlyRelevant, groupsInTab(groups, 'activas', NOW, rowFilters.minScore(8)).length)
  assert.equal(
    kpis.closingThisWeek,
    groupsInTab(groups, 'activas', NOW, rowFilters.closingThisWeek(NOW)).length
  )
  // T1 counts once although three companies have it.
  assert.ok(groupsInTab(groups, 'activas', NOW).some((g) => g.key === 'T1' && g.rows.length === 3))
})

test('a dismissed row of a shared tender does not make it count as dismissed', () => {
  const groups = groupByTender(rows, NOW)
  assert.ok(!groupsInTab(groups, 'desestimadas', NOW).some((g) => g.key === 'T1'))
})

test('ordering: "cierre" earliest closing first (nulls last); "recientes" newest first', () => {
  const groups = groupByTender(
    [
      row('X', 'A', { closingDate: null }),
      row('Y', 'A', { closingDate: days(9) }),
      row('Z', 'A', { closingDate: days(2), createdAt: days(-99) }),
    ],
    NOW
  )
  assert.deepEqual(
    sortGroups(groups, 'cierre').map((g) => g.key),
    ['Z', 'Y', 'X']
  )
  assert.deepEqual(sortGroups(groups, 'recientes').map((g) => g.key)[2], 'Z')
})

test('consolidated listing: distinct tab counts partition todas; page of ordered groups', () => {
  const all = consolidatedListing(rows, { tab: 'activas', now: NOW, orden: 'cierre', page: 1, pageSize: 2 })
  assert.deepEqual(all.counts, { activas: 3, cerradas: 2, desestimadas: 1, todas: 6 })
  assert.equal(all.counts.activas + all.counts.cerradas + all.counts.desestimadas, all.counts.todas)
  assert.equal(all.total, 3)
  // Activas ordered by closing: T4 (OFERTADA, past closing), T1 (3 days), T6 (5 days).
  assert.deepEqual(
    all.pageGroups.map((g) => g.key),
    ['T4', 'T1']
  )
  const page2 = consolidatedListing(rows, { tab: 'activas', now: NOW, orden: 'cierre', page: 2, pageSize: 2 })
  assert.deepEqual(
    page2.pageGroups.map((g) => g.key),
    ['T6']
  )

  // Empresa filter narrows the counts too and keeps the partition.
  const b = consolidatedListing(rows, {
    tab: 'desestimadas',
    now: NOW,
    orden: 'recientes',
    page: 1,
    pageSize: 20,
    scope: rowFilters.company('B'),
  })
  assert.deepEqual(b.counts, { activas: 0, cerradas: 0, desestimadas: 3, todas: 3 })
  assert.equal(b.total, 3)

  // Sub-filters change the list, not the tab counts.
  const hot = consolidatedListing(rows, {
    tab: 'activas',
    now: NOW,
    orden: 'cierre',
    page: 1,
    pageSize: 20,
    filter: rowFilters.minScore(8),
  })
  assert.equal(hot.counts.activas, 3)
  assert.deepEqual(
    hot.pageGroups.map((g) => g.key),
    ['T6', 'T1'] // T1 keeps only A's row (score 9, closing in 20 days)
  )
  assert.deepEqual(hot.pageGroups[1].rows.map((r) => r.companyId), ['A'])
})
