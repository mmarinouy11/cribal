import { addCivilDays, montevideoToday } from '@/lib/dates'
import { isUyBusinessDay } from '@/lib/holidays-uy'
import type { StoredConditions } from '@/lib/tender-conditions/stored'
import { reconcileOpening, requirementBadge, requirementHandling } from '@/lib/tender-conditions/requirements'
import { trustedValue } from '@/lib/tender-conditions/value-check'
import { wallIsoToDate } from '@/lib/tender-conditions/view'
import type { CheckStatus } from '@/lib/compliance/checks'

// "Gestiones que vencen": the dated steps of the calls a company is working on
// (PROCESANDO / PENDIENTE_RESPUESTA) — the site visit, the questions deadline
// and the deadlines of EXTERNAL requirements — that are trusted (the value is
// in its citation, ARCE's, or calculated; lib/tender-conditions/arce-dates.ts),
// not marked Hecho / No aplica, due in the window and not at the very date and
// time of the call's closing (that is the closing itself). Excluyentes first. Pure.

/** One call being worked on, with its conditions as shown (reconciled with ARCE). */
export interface GestionSource {
  opportunityId: string
  /** "CD 7044/2026 Corte Electoral". */
  ref: string
  conditions: StoredConditions
  checks: ReadonlyMap<string, { status: CheckStatus }>
  /** ARCE's "Aclaraciones hasta" (wall ISO), which wins over the pliego's questions deadline. */
  arceClarifications: string | null
  /** The call's closing (wall ISO): a step due exactly then is the closing itself, not a gestión of its own. */
  closing?: string | null
}

export interface GestionItem {
  opportunityId: string
  ref: string
  title: string
  /** Wall ISO ("2026-12-10T10:00" or "2026-12-10"). */
  dueAt: string
  exclusionary: boolean
}

/** today: due later today; next: from tomorrow through the 3rd business day. */
export type GestionWindow = 'today' | 'next'

export const GESTION_BUSINESS_DAYS = 3

const pad = (n: number) => String(n).padStart(2, '0')
const dayKey = (d: Date) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`

/** The civil day N business days (Mon–Fri, no UY holidays) after `day`. */
function addBusinessDays(day: Date, n: number): Date {
  let d = day
  let left = n
  while (left > 0) {
    d = addCivilDays(d, 1)
    if (isUyBusinessDay(d)) left--
  }
  return d
}

function inWindow(dueAt: string, window: GestionWindow, now: Date): boolean {
  const today = montevideoToday(now)
  const day = dueAt.slice(0, 10)
  if (window === 'today') {
    if (day !== dayKey(today)) return false
    const instant = dueAt.includes('T') ? wallIsoToDate(dueAt) : null
    // A step with a time that already passed is not "vence hoy" any more.
    return instant === null || instant.getTime() + 3 * 3600 * 1000 >= now.getTime()
  }
  return day > dayKey(today) && day <= dayKey(addBusinessDays(today, GESTION_BUSINESS_DAYS))
}

const WEEKDAYS = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb']

/** "vence hoy 10:00", "vence mañana 10:00", "vence el jue 17/12 10:00" (no time when the step has none). */
export function dueLabel(dueAt: string, now: Date): string {
  const today = montevideoToday(now)
  const day = dueAt.slice(0, 10)
  const time = dueAt.includes('T') ? ` ${dueAt.slice(11, 16)}` : ''
  if (day === dayKey(today)) return `vence hoy${time}`
  if (day === dayKey(addCivilDays(today, 1))) return `vence mañana${time}`
  const [y, m, d] = day.split('-').map(Number)
  const wd = new Date(Date.UTC(y, m - 1, d)).getUTCDay()
  return `vence el ${WEEKDAYS[wd]} ${pad(d)}/${pad(m)}${time}`
}

const DONE: ReadonlySet<CheckStatus> = new Set(['DONE', 'NA'])

/** The due steps of the calls in the window, excluyentes first, then by date. */
export function dueGestiones(sources: readonly GestionSource[], window: GestionWindow, now: Date): GestionItem[] {
  const out: GestionItem[] = []
  for (const s of sources) {
    const c = s.conditions
    const push = (title: string, dueAt: string, exclusionary: boolean) => {
      if (!inWindow(dueAt, window, now)) return
      // Due at the very date and time of the closing: it is handing in the offer (already "Cierra …").
      if (s.closing && dueAt.includes('T') && dueAt.slice(0, 16) === s.closing.slice(0, 16)) return
      if (out.some((i) => i.opportunityId === s.opportunityId && i.dueAt === dueAt && i.title === title)) return
      out.push({ opportunityId: s.opportunityId, ref: s.ref, title, dueAt, exclusionary })
    }
    const external = c.requirements.filter((r) => requirementHandling(r) === 'EXTERNAL')
    const marked = (key: string) => DONE.has(s.checks.get(key)?.status ?? 'PENDING')
    // EXTERNAL requirements with a trusted deadline, not marked.
    for (const r of external) {
      if (!r.dueAt || r.citation.valueVerified === false || marked(r.key)) continue
      push(r.title, r.dueAt, requirementBadge(r) === 'EXCLUYENTE')
    }
    // The site visit: named after its requirement when there is one (and skipped when that one is marked).
    const visit = trustedValue(c.dates.siteVisit)
    if (visit) {
      const req = external.find((r) => r.category === 'VISITA')
      if (!req || !marked(req.key)) {
        const dueAlready = req?.dueAt && req.citation.valueVerified !== false
        if (!dueAlready) push(req?.title ?? 'Visita', visit.value, req ? requirementBadge(req) === 'EXCLUYENTE' : false)
      }
    }
    // Questions / clarifications: ARCE's date wins.
    const questions = reconcileOpening(s.arceClarifications, trustedValue(c.dates.questionsDeadline))
    if (questions) push('Consultas / aclaraciones hasta', questions.value, false)
  }
  return out.sort((a, b) => Number(b.exclusionary) - Number(a.exclusionary) || a.dueAt.localeCompare(b.dueAt))
}
