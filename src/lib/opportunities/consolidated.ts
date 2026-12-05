import { OpportunityStatus } from '@prisma/client'
import { closingCutoffForNow } from '@/lib/dates'
import { ACTIVE_STATUSES, OPEN_STATUSES, effectiveStatus } from './active'

// "Todas mis empresas" (M6): the same ARCE tender exists as one Opportunity per
// company (opportunityId = the ARCE id, unique per company). Consolidated views
// group rows by opportunityId — one row per TENDER with a badge per company —
// and every consolidated count is a count of DISTINCT tenders computed with the
// same functions the lists use, so a card and the list it links to always
// agree. Pure (no Prisma client): the pages load light rows and call these.
//
// Grouping rule (one tab per tender, so the tabs partition "Todas"):
//   - each row has the tab of its effective status (activas / cerradas /
//     desestimadas — a partition per row, as in the single-company lists);
//   - a tender's tab is the "most alive" tab among its rows:
//     activas > cerradas > desestimadas.
//   Sub-filters (empresa, estado, nuevas, score, cierre…) apply to ROWS first:
//   a tender is kept with its matching rows only, and its tab is recomputed
//   from those rows. So with any filter the tabs still partition "Todas"
//   (activas + cerradas + desestimadas = todas, counted in distinct tenders).

export type ListTab = 'activas' | 'cerradas' | 'desestimadas'
export type TabOrAll = ListTab | 'todas'

export interface TenderRow {
  id: string
  /** ARCE id ("arce|1345906"): the grouping key across companies. */
  opportunityId: string
  companyId: string
  status: OpportunityStatus
  closingDate: Date | null
  createdAt: Date
  score: number
  category: string | null
}

export interface TenderGroup<T extends TenderRow> {
  key: string
  /** One row per company, in the order they were loaded. */
  rows: T[]
  tab: ListTab
}

const DAY_MS = 24 * 60 * 60 * 1000
const TAB_RANK: Record<ListTab, number> = {
  activas: 0,
  cerradas: 1,
  desestimadas: 2,
}

/** The tab of one company's row, by its effective status. */
export function rowTab(row: Pick<TenderRow, 'status' | 'closingDate'>, now: Date): ListTab {
  const effective = effectiveStatus(row, now)
  if (ACTIVE_STATUSES.includes(effective)) return 'activas'
  if (effective === OpportunityStatus.DESESTIMADA) return 'desestimadas'
  return 'cerradas'
}

/** Group rows by tender (opportunityId), keeping first-seen order. */
export function groupByTender<T extends TenderRow>(rows: readonly T[], now: Date): TenderGroup<T>[] {
  const byKey = new Map<string, T[]>()
  for (const row of rows) {
    const list = byKey.get(row.opportunityId)
    if (list) list.push(row)
    else byKey.set(row.opportunityId, [row])
  }
  return [...byKey.entries()].map(([key, groupRows]) => ({
    key,
    rows: groupRows,
    tab: bestTab(groupRows, now),
  }))
}

function bestTab(rows: readonly TenderRow[], now: Date): ListTab {
  return rows.map((r) => rowTab(r, now)).reduce((best, t) => (TAB_RANK[t] < TAB_RANK[best] ? t : best))
}

export type RowPredicate<T extends TenderRow = TenderRow> = (row: T) => boolean

/**
 * Groups shown in `tab`, sub-filtered per row: each group keeps only its
 * matching rows and takes its tab from them (see the grouping rule above).
 */
export function groupsInTab<T extends TenderRow>(
  groups: readonly TenderGroup<T>[],
  tab: TabOrAll,
  now: Date,
  predicate: RowPredicate<T> = () => true
): TenderGroup<T>[] {
  const out: TenderGroup<T>[] = []
  for (const g of groups) {
    const rows = g.rows.filter(predicate)
    if (rows.length === 0) continue
    const groupTab = bestTab(rows, now)
    if (tab === 'todas' || groupTab === tab) out.push({ key: g.key, rows, tab: groupTab })
  }
  return out
}

/** Combine row predicates (all must hold). */
export function allOf<T extends TenderRow>(
  ...predicates: (RowPredicate<T> | null | undefined)[]
): RowPredicate<T> {
  const list = predicates.filter((p): p is RowPredicate<T> => typeof p === 'function')
  return (row) => list.every((p) => p(row))
}

// Row predicates shared by the KPI cards and the list sub-filters (the same
// rules as the single-company Prisma filters).
export const rowFilters = {
  /** "Nuevas esta semana": NUEVA, created in the last 7 days. */
  newThisWeek:
    (now: Date): RowPredicate =>
    (r) =>
      r.status === OpportunityStatus.NUEVA && r.createdAt.getTime() >= now.getTime() - 7 * DAY_MS,
  /** "Muy relevantes" / minScore filter. */
  minScore:
    (min: number): RowPredicate =>
    (r) =>
      r.score >= min,
  /** "Cierran esta semana": open, closing between now (not past) and 7 days ahead. */
  closingThisWeek:
    (now: Date): RowPredicate =>
    (r) =>
      OPEN_STATUSES.includes(r.status) &&
      r.closingDate !== null &&
      r.closingDate.getTime() >= closingCutoffForNow(now).getTime() &&
      r.closingDate.getTime() <= now.getTime() + 7 * DAY_MS,
  status:
    (status: OpportunityStatus): RowPredicate =>
    (r) =>
      r.status === status,
  category:
    (category: string): RowPredicate =>
    (r) =>
      r.category === category,
  company:
    (companyId: string): RowPredicate =>
    (r) =>
      r.companyId === companyId,
}

export interface ConsolidatedKpis {
  /** Distinct tenders with at least one active row (= the Activas tab). */
  active: number
  /** Distinct tenders with an active NUEVA row created in the last 7 days. */
  newThisWeek: number
  /** Distinct tenders with an active row scoring ≥ 8. */
  highlyRelevant: number
  /** Distinct tenders with a row closing this week (open, not past). */
  closingThisWeek: number
}

/** KPI cards under "Todas": exactly the sizes of the lists they link to. */
export function consolidatedKpis<T extends TenderRow>(rows: readonly T[], now: Date): ConsolidatedKpis {
  const groups = groupByTender(rows, now)
  return {
    active: groupsInTab(groups, 'activas', now).length,
    newThisWeek: groupsInTab(groups, 'activas', now, rowFilters.newThisWeek(now)).length,
    highlyRelevant: groupsInTab(groups, 'activas', now, rowFilters.minScore(8)).length,
    closingThisWeek: groupsInTab(groups, 'activas', now, rowFilters.closingThisWeek(now)).length,
  }
}

/** Sort groups: "cierre" = earliest closing first (nulls last, then newest); "recientes" = newest first. */
export function sortGroups<T extends TenderRow>(
  groups: TenderGroup<T>[],
  order: 'cierre' | 'recientes'
): TenderGroup<T>[] {
  const closing = (g: TenderGroup<T>) =>
    Math.min(...g.rows.map((r) => (r.closingDate ? r.closingDate.getTime() : Number.POSITIVE_INFINITY)))
  const newest = (g: TenderGroup<T>) => Math.max(...g.rows.map((r) => r.createdAt.getTime()))
  return [...groups].sort((a, b) => {
    if (order === 'cierre') {
      const diff = closing(a) - closing(b)
      if (diff !== 0 && Number.isFinite(diff)) return diff
      if (closing(a) !== closing(b)) return Number.isFinite(closing(a)) ? -1 : 1
    }
    return newest(b) - newest(a)
  })
}

export interface ConsolidatedListing<T extends TenderRow> {
  /** Distinct tenders per tab (the tab badges). */
  counts: Record<TabOrAll, number>
  /** Distinct tenders in the current tab after every sub-filter. */
  total: number
  /** The groups of the requested page, already ordered. */
  pageGroups: TenderGroup<T>[]
}

/**
 * The consolidated /oportunidades list: tab counts (narrowed only by `scope`,
 * i.e. the Empresa filter, as the single-company counts ignore the
 * sub-filters), and the ordered page of groups after `filter` (every sub-filter).
 * Counts and lists use groupsInTab, so activas + cerradas + desestimadas = todas.
 */
export function consolidatedListing<T extends TenderRow>(
  rows: readonly T[],
  opts: {
    tab: TabOrAll
    now: Date
    orden: 'cierre' | 'recientes'
    page: number
    pageSize: number
    scope?: RowPredicate<T>
    filter?: RowPredicate<T>
  }
): ConsolidatedListing<T> {
  const { tab, now, orden, page, pageSize } = opts
  const groups = groupByTender(rows, now)
  const scope = opts.scope ?? (() => true)
  const counts: Record<TabOrAll, number> = {
    activas: groupsInTab(groups, 'activas', now, scope).length,
    cerradas: groupsInTab(groups, 'cerradas', now, scope).length,
    desestimadas: groupsInTab(groups, 'desestimadas', now, scope).length,
    todas: groupsInTab(groups, 'todas', now, scope).length,
  }
  const listed = sortGroups(groupsInTab(groups, tab, now, allOf(scope, opts.filter)), orden)
  return { counts, total: listed.length, pageGroups: listed.slice((page - 1) * pageSize, page * pageSize) }
}
