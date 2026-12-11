import { getBusinessDaysUntilClosing, urgencyLevel, type UrgencyKey } from '@/lib/urgency-utils'
import { isClosingInPast } from '@/lib/dates'
import type { StoredConditions } from '@/lib/tender-conditions/stored'
import type { Requirement, RequirementHandling } from '@/lib/tender-conditions/schema'
import {
  BADGE_ORDER,
  effectiveDueAt,
  isQuotingRequirement,
  reconcileOpening,
  requirementBadge,
  requirementHandling,
  type RequirementBadge,
} from '@/lib/tender-conditions/requirements'
import { formatWallIso, wallIsoToDate } from '@/lib/tender-conditions/view'
import { trustedValue } from '@/lib/tender-conditions/value-check'
import { completionMarkers } from '@/lib/proposal/markers'
import { tokenSimilarity } from '@/lib/tender-conditions/similarity'
import { AUTO_PREFIX } from '@/lib/tender-conditions/remap'
import type { CheckStatus } from './checks'
import type { QuoteIssue } from './quote-validation'

// The compliance checklist of the Propuesta tab (PROP1), built from the call's
// READY conditions — trusted values only — plus the company's checks, the
// proposal's coverage and the quote validation. Pure: the page and the client
// component both call it (the client with its optimistic checks).

export type RowStatus =
  /** EXTERNAL: marked by hand. */
  | 'DONE'
  | 'NA'
  | 'PENDING'
  /** IN_PROPOSAL / DATA: computed from the proposal. */
  | 'COVERED'
  | 'NOT_COVERED'
  | 'NO_PROPOSAL'

export interface ChecklistRow {
  key: string
  title: string
  badge: RequirementBadge
  handling: RequirementHandling
  status: RowStatus
  note: string | null
  /** Trusted deadline (wall ISO), ARCE's opening when it is the opening. */
  due: string | null
  businessDaysLeft: number | null
  urgency: UrgencyKey | null
  /** IN_PROPOSAL not covered: what the proposal does not mention. */
  missingText: string | null
}

export interface CoverageInfo {
  /** Requirement keys the generator said it covered (verified by code). */
  covered: ReadonlySet<string>
}

export type { QuoteIssue } from './quote-validation'

export interface ChecklistInput {
  conditions: StoredConditions
  /** ARCE's opening (wall ISO): the source of truth for the opening. */
  arceOpening: string | null
  checks: ReadonlyMap<string, { status: CheckStatus; note: string | null }>
  /** Null while there is no generated proposal. */
  coverage: CoverageInfo | null
  proposalText: string | null
  /** Part 3: issues of the quote against the pliego (null = nothing to check). */
  quoteIssues?: readonly QuoteIssue[] | null
  now?: Date
}

/** The synthetic row that stands for every quoting requirement. */
export const QUOTING_ROW_KEY = 'forma-de-cotizar'

/** A mark on a requirement that the current pliego no longer has. */
export interface OrphanMark {
  key: string
  title: string
  status: CheckStatus
  note: string | null
}

export interface Checklist {
  /** Marks kept on requirements that "ya no figuran en el pliego actual" (folded group). */
  orphans: OrphanMark[]
  /** "Forma de cotizar": the quoting requirements folded into one row (null without them). */
  quoting: ChecklistRow | null
  inProposal: ChecklistRow[]
  external: ChecklistRow[]
  data: ChecklistRow[]
  /** [COMPLETAR: …] markers still in the proposal text. */
  markers: string[]
  /** DATA requirements of the pliego neither covered by the proposal nor named by a marker. */
  dataRequests: ChecklistRow[]
  /** markers + dataRequests: "N datos para completar" (they are listed under the proposal text). */
  dataToComplete: number
  quoteIssues: QuoteIssue[]
  ready: number
  total: number
  pendingExternal: number
  /** The next trusted deadline still ahead ("Visita: vence el 15/12 10:00"). */
  nextDeadline: { label: string; value: string; urgency: UrgencyKey | null } | null
  /** Excluyentes still pending (EXTERNAL not marked, IN_PROPOSAL not covered). */
  blockingExclusionary: ChecklistRow[]
}

const READY_STATUSES: ReadonlySet<RowStatus> = new Set(['DONE', 'NA', 'COVERED'])

export function isRowReady(row: ChecklistRow): boolean {
  return READY_STATUSES.has(row.status)
}

function rowStatus(r: Requirement, handling: RequirementHandling, input: ChecklistInput): RowStatus {
  if (handling === 'EXTERNAL') {
    // Only a person's mark counts here (an automatic coverage row is the proposal's).
    const check = input.checks.get(r.key)
    return check && !check.note?.startsWith(AUTO_PREFIX) ? check.status : 'PENDING'
  }
  if (!input.coverage) return 'NO_PROPOSAL'
  return input.coverage.covered.has(r.key) ? 'COVERED' : 'NOT_COVERED'
}

export function buildChecklist(input: ChecklistInput): Checklist {
  const now = input.now ?? new Date()
  const c = input.conditions
  const opening = reconcileOpening(input.arceOpening, c.dates.opening)
  const allRows: (ChecklistRow & { quotingRequirement: boolean })[] = [...c.requirements]
    .sort((a, b) => BADGE_ORDER[requirementBadge(a)] - BADGE_ORDER[requirementBadge(b)])
    .map((r) => {
      const handling = requirementHandling(r)
      const status = rowStatus(r, handling, input)
      // A deadline only when its value is in its citation (or it is ARCE's opening).
      const due = r.citation.valueVerified === false ? null : effectiveDueAt(r.dueAt, c.dates.opening?.value ?? null, opening)
      const dueDate = due ? wallIsoToDate(due) : null
      const future = dueDate !== null && !isClosingInPast(dueDate, now)
      return {
        key: r.key,
        title: r.title,
        badge: requirementBadge(r),
        handling,
        status,
        note: input.checks.get(r.key)?.note ?? null,
        due,
        businessDaysLeft: dueDate && future ? getBusinessDaysUntilClosing(dueDate, now) : null,
        urgency: dueDate ? urgencyLevel(dueDate, now) : null,
        missingText: status === 'NOT_COVERED' ? `La propuesta no menciona: ${r.title}` : null,
        quotingRequirement: isQuotingRequirement(r),
      }
    })

  // The quoting requirements fold into one "Forma de cotizar" row: covered when
  // the proposal covers all of them and the quote has no errors.
  const quotingRows = allRows.filter((r) => r.quotingRequirement)
  const quoteErrors = (input.quoteIssues ?? []).filter((i) => i.level === 'error')
  const quoting: ChecklistRow | null = quotingRows.length
    ? (() => {
        const uncovered = quotingRows.filter((r) => r.status === 'NOT_COVERED')
        const status: RowStatus = !input.coverage
          ? 'NO_PROPOSAL'
          : uncovered.length || quoteErrors.length
            ? 'NOT_COVERED'
            : 'COVERED'
        const badge = quotingRows.map((r) => r.badge).sort((a, b) => BADGE_ORDER[a] - BADGE_ORDER[b])[0]
        return {
          key: QUOTING_ROW_KEY,
          title: 'Forma de cotizar',
          badge,
          handling: 'IN_PROPOSAL',
          status,
          note: null,
          due: null,
          businessDaysLeft: null,
          urgency: null,
          missingText: uncovered.length ? `La propuesta no menciona: ${uncovered.map((r) => r.title).join('; ')}` : null,
        }
      })()
    : null
  const rows: ChecklistRow[] = [...allRows.filter((r) => !r.quotingRequirement), ...(quoting ? [quoting] : [])]

  const inProposal = rows.filter((r) => r.handling === 'IN_PROPOSAL' && r.key !== QUOTING_ROW_KEY)
  const external = rows.filter((r) => r.handling === 'EXTERNAL')
  const data = rows.filter((r) => r.handling === 'DATA')

  // The next trusted deadline: pending requirements, then the key dates.
  const candidates: { label: string; value: string }[] = rows
    .filter((r) => r.due && !isRowReady(r))
    .map((r) => ({ label: r.title, value: r.due as string }))
  const visit = trustedValue(c.dates.siteVisit)
  if (visit) candidates.push({ label: 'Visita', value: visit.value })
  const questions = trustedValue(c.dates.questionsDeadline)
  if (questions) candidates.push({ label: 'Consultas', value: questions.value })
  if (opening && (opening.source === 'ARCE' || trustedValue(c.dates.opening))) candidates.push({ label: 'Apertura', value: opening.value })
  const upcoming = candidates
    .map((d) => ({ ...d, date: wallIsoToDate(d.value) }))
    .filter((d): d is { label: string; value: string; date: Date } => d.date !== null && !isClosingInPast(d.date, now))
    .sort((a, b) => a.date.getTime() - b.date.getTime())[0]

  const markers = input.proposalText ? completionMarkers(input.proposalText) : []
  const dataRequests = pendingDataRequests(data, markers)
  // Marks whose requirement is gone (kept, never deleted): named from the retired list.
  const live = new Set(c.requirements.map((r) => r.key))
  const retired = new Map((c.retiredRequirements ?? []).map((r) => [r.key, r.title]))
  const orphans: OrphanMark[] = [...input.checks]
    .filter(([key, check]) => !live.has(key) && !key.startsWith('~') && !check.note?.startsWith(AUTO_PREFIX))
    .map(([key, check]) => ({
      key,
      title: retired.get(key) ?? retired.get(key.split('~')[0]) ?? key.split('~')[0].replace(/-/g, ' '),
      status: check.status,
      note: check.note,
    }))

  return {
    orphans,
    quoting,
    inProposal,
    external,
    data,
    markers,
    dataRequests,
    dataToComplete: markers.length + dataRequests.length,
    quoteIssues: [...(input.quoteIssues ?? [])],
    ready: rows.filter(isRowReady).length,
    total: rows.length,
    pendingExternal: external.filter((r) => r.status === 'PENDING').length,
    nextDeadline: upcoming
      ? { label: upcoming.label, value: upcoming.value, urgency: urgencyLevel(upcoming.date, now) }
      : null,
    blockingExclusionary: rows.filter(
      (r) => r.badge === 'EXCLUYENTE' && (r.status === 'PENDING' || r.status === 'NOT_COVERED' || r.status === 'NO_PROPOSAL')
    ),
  }
}

/** "Visita: vence el 15/12 10:00". */
export function deadlineText(d: { label: string; value: string }): string {
  return `${d.label}: vence el ${formatWallIso(d.value).replace(/\/\d{4}/, '')}`
}

/** "vence en 3 días hábiles" / "vence hoy" / "venció". */
export function dueText(row: Pick<ChecklistRow, 'due' | 'businessDaysLeft'>, now: Date = new Date()): string | null {
  if (!row.due) return null
  const date = wallIsoToDate(row.due)
  if (!date) return null
  if (isClosingInPast(date, now)) return 'venció'
  const n = row.businessDaysLeft ?? 0
  if (n === 0) return 'vence hoy'
  return `vence en ${n} día${n === 1 ? '' : 's'} hábil${n === 1 ? '' : 'es'}`
}

/** A marker ("[COMPLETAR: número de cuenta bancaria]") that names a requested datum. */
export function markerNamesRequest(marker: string, title: string): boolean {
  return tokenSimilarity(marker, title) >= 0.5
}

/**
 * DATA requirements still to fill: not covered by the proposal and not
 * already asked for by a [COMPLETAR: …] marker (no double listing). Pure.
 */
export function pendingDataRequests<T extends { title: string; status?: RowStatus }>(
  requests: readonly T[],
  markers: readonly string[]
): T[] {
  return requests.filter((r) => r.status !== 'COVERED' && !markers.some((m) => markerNamesRequest(m, r.title)))
}
