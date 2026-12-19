import { formatClosingDateTime, formatWallDate } from '@/lib/dates'
import { storedConditionsSchema, type StoredConditions } from './stored'
import type { Citation, Requirement } from './schema'
import { BADGE_ORDER, reconcileOpening, requirementBadge } from './requirements'
import { trustedValue } from './value-check'
import { visitView, type VisitView } from './visit'

// Reading the stored conditions for the ficha and the AI consumers. Pure.

export type ConditionsStatus = 'PENDING' | 'RUNNING' | 'READY' | 'NO_DOCUMENTS' | 'FAILED'

/** The stored structured data, or null when absent / of another shape. */
/** Values not written in their citation, counted on the version shown (after reconciling with ARCE). Pure. */
export function valueMismatchCount(c: StoredConditions): number {
  const d = c.dates
  const cited = [d.siteVisit, d.questionsDeadline, d.opening, d.deliveryMaxDays, d.offerValidityDays, c.quoting.maxPrice]
    .filter((f): f is NonNullable<typeof f> => f !== null)
    .map((f) => f.citation)
  const dueCitations = c.requirements.filter((r) => r.dueAt).map((r) => r.citation)
  return [...cited, ...dueCitations].filter((citation) => citation.valueVerified === false).length
}

/**
 * The version to use: READY's, or the one kept while a regeneration runs or
 * after it failed (a provider error never replaces a good version). Pure.
 */
export function usableConditions(state: { status: ConditionsStatus; conditions: StoredConditions | null } | null): StoredConditions | null {
  if (!state?.conditions || state.status === 'NO_DOCUMENTS') return null
  return state.conditions
}

export function readStoredConditions(value: unknown): StoredConditions | null {
  const parsed = storedConditionsSchema.safeParse(value)
  return parsed.success ? parsed.data : null
}

/**
 * A model wall time ("2026-12-21T11:00" / "2026-12-21") as the project stores
 * dates: Montevideo wall numbers in the UTC fields (see lib/dates.ts).
 */
export function wallIsoToDate(value: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?$/.exec(value)
  if (!m) return null
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4] ?? 0), Number(m[5] ?? 0)))
  return Number.isNaN(d.getTime()) ? null : d
}

/** A dated visit as shown: "21/12/2026 11:00" or "21/12/2026 · lunes a viernes de 8 a 13". Pure. */
export function visitDateText(v: Extract<VisitView, { kind: 'date' }>): string {
  return v.schedule ? `${formatWallIso(v.value)} · ${v.schedule}` : formatWallIso(v.value)
}

/** The visit for the AI context: the schedule text, the date, or "not verified". */
function visitLine(v: VisitView | null): string {
  if (!v) return UNVERIFIED
  if (v.kind === 'text') return v.text
  return v.unverified ? UNVERIFIED : visitDateText(v)
}

/** "21/12/2026 11:00" or "21/12/2026" (no time), with the shared date helpers. */
export function formatWallIso(value: string): string {
  const d = wallIsoToDate(value)
  if (!d) return value
  return value.includes('T') ? formatClosingDateTime(d) : formatWallDate(d)
}

export const CATEGORY_LABEL: Record<Requirement['category'], string> = {
  DOCUMENTO: 'Documentación',
  GARANTIA: 'Garantías',
  VISITA: 'Visitas',
  MUESTRA: 'Muestras',
  TECNICO: 'Requisitos técnicos',
  NORMA: 'Normas',
  ADMINISTRATIVO: 'Administrativos',
  COTIZACION: 'Forma de cotizar',
  OTRO: 'Otros',
}

/** Requirements grouped by category, in CATEGORY_LABEL order, exclusionary first in each. */
export function groupRequirements(reqs: readonly Requirement[]): { category: Requirement['category']; items: Requirement[] }[] {
  return (Object.keys(CATEGORY_LABEL) as Requirement['category'][])
    .map((category) => ({
      category,
      items: reqs
        .filter((r) => r.category === category)
        .sort((a, b) => Number(b.exclusionary) - Number(a.exclusionary) || Number(b.mandatory) - Number(a.mandatory)),
    }))
    .filter((g) => g.items.length > 0)
}

export const CURRENCY_LABEL: Record<'UYU' | 'USD' | 'ANY', string> = {
  UYU: 'Pesos uruguayos',
  USD: 'Dólares',
  ANY: 'Cualquier moneda',
}

export const VAT_LABEL: Record<'SIN_IVA' | 'CON_IVA' | 'DESGLOSADO', string> = {
  SIN_IVA: 'Precios sin IVA',
  CON_IVA: 'Precios con IVA incluido',
  DESGLOSADO: 'Precio e IVA por separado',
}

/**
 * The conditions as plain text for AI prompts (chat, market analysis,
 * proposal): summary, how to quote, key dates and requirements. The only
 * source about this call's terms for those prompts.
 */
const UNVERIFIED = 'el pliego lo menciona, pero el dato no figura en la cita (no lo afirmes)'

export function conditionsPromptText(c: StoredConditions): string {
  const lines: string[] = ['Resumen:', overviewOf(c).text.trim()]
  for (const p of c.particulars ?? []) lines.push(`- ${p.title}: ${p.detail}`)
  if (c.openingHeld) {
    const o = c.openingHeld
    lines.push(
      `Apertura ya realizada (según ${o.citation.document})${o.date ? `: ${formatWallIso(o.date)}` : ''}${
        o.offersCount !== null ? `, ${o.offersCount} oferta(s)` : ''
      }.`
    )
  }
  const q = c.quoting
  const quoting = [
    q.currency && `Moneda: ${CURRENCY_LABEL[q.currency.value]}`,
    q.vatBasis && `IVA: ${VAT_LABEL[q.vatBasis.value]}`,
    q.partialItemsAllowed && `Cotización parcial: ${q.partialItemsAllowed.value ? 'permitida' : 'no permitida'}`,
    q.maxPrice && `Precio máximo: ${trustedValue(q.maxPrice) ? q.maxPrice.value : UNVERIFIED}`,
    q.priceAdjustment && `Ajuste de precios: ${q.priceAdjustment.value}`,
  ].filter(Boolean)
  if (quoting.length) lines.push('Cómo cotizar:', ...quoting.map((l) => `- ${l}`))
  const d = c.dates
  // A date / number not written in its own citation is not passed on as a fact.
  const dates = [
    d.siteVisit && `Visita: ${visitLine(visitView(d.siteVisit.value, d.siteVisit.citation))}`,
    d.questionsDeadline &&
      `Consultas hasta: ${trustedValue(d.questionsDeadline) ? formatWallIso(d.questionsDeadline.value) : UNVERIFIED}`,
    d.opening && `Apertura: ${trustedValue(d.opening) ? formatWallIso(d.opening.value) : UNVERIFIED}`,
    d.deliveryMaxDays &&
      `Plazo máximo de entrega: ${trustedValue(d.deliveryMaxDays) ? `${d.deliveryMaxDays.value} días` : UNVERIFIED}`,
    d.offerValidityDays &&
      `Mantenimiento de oferta: ${trustedValue(d.offerValidityDays) ? `${d.offerValidityDays.value} días` : UNVERIFIED}`,
  ].filter(Boolean)
  if (dates.length) lines.push('Fechas clave:', ...dates.map((l) => `- ${l}`))
  if (c.requirementsMissing) {
    lines.push('Requisitos: no se pudieron extraer; no afirmes qué requisitos pide el pliego.')
  } else if (c.requirements.length) {
    lines.push('Requisitos:')
    for (const r of c.requirements) {
      const flags = [r.exclusionary ? 'excluyente' : null, r.mandatory ? 'obligatorio' : 'opcional'].filter(Boolean)
      const due = r.dueAt && r.citation.valueVerified !== false ? `, hasta ${formatWallIso(r.dueAt)}` : ''
      lines.push(`- ${r.title} (${flags.join(', ')}${due})${r.detail ? `: ${r.detail}` : ''}`)
    }
  }
  if (c.evaluationCriteria.length) {
    lines.push('Criterios de evaluación:', ...c.evaluationCriteria.map((e) => `- ${e.criterion}${e.weight ? ` (${e.weight})` : ''}`))
  }
  return lines.join('\n')
}

/** What the ficha's conditions panel shows. Pure. */
export type ConditionsPanelMode =
  | { kind: 'ready' }
  | { kind: 'generating'; hasPrevious: boolean }
  | { kind: 'no-documents' }
  | { kind: 'failed'; hasPrevious: boolean }
  | { kind: 'none' }

export function conditionsPanelMode(
  state: { status: ConditionsStatus; hasConditions: boolean } | null
): ConditionsPanelMode {
  if (!state) return { kind: 'none' }
  switch (state.status) {
    case 'READY':
      return state.hasConditions ? { kind: 'ready' } : { kind: 'generating', hasPrevious: false }
    case 'PENDING':
    case 'RUNNING':
      return { kind: 'generating', hasPrevious: state.hasConditions }
    case 'NO_DOCUMENTS':
      return { kind: 'no-documents' }
    case 'FAILED':
      return { kind: 'failed', hasPrevious: state.hasConditions }
  }
}

export interface KeyFact {
  key: string
  label: string
  value: string
  /** The citation (absent when the value is ARCE's own). */
  citation: Citation | null
  /** The value is not written in its citation: shown struck, never used. */
  unverified: boolean
  /** "el pliego indica …" when ARCE's date differs from the pliego's. */
  note: string | null
  /** A link (the pliego download, a contact e-mail). */
  href?: string
  /** A pliego datum still being extracted ("Generando condiciones del pliego…"). */
  pending?: boolean
}

/** What ARCE says about the call, already in the shapes the card shows (wall ISO for dates). */
export interface ArceKeyData {
  /** "Fecha Publicación" (already formatted: a date without time). */
  publicationDate: string | null
  /** "Aclaraciones hasta": ARCE's questions deadline. */
  clarifications: string | null
  prorrogas: string | null
  /** "Recepción de ofertas hasta". */
  closing: string | null
  /** "Acto de Apertura" (ARCE's; the closing when ARCE has no separate one). */
  opening: string | null
  electronic: boolean | null
  contactName: string | null
  contactEmail: string | null
  contactPhone: string | null
  pliegoUrl: string | null
}

export const PENDING_TEXT = 'Generando condiciones del pliego…'
export const QUOTING_MISSING_TEXT = 'No pudimos extraer la forma de cotizar; probá Regenerar'

/**
 * The "Datos clave" card of Detalle: every date of the call, then the rest,
 * one line per datum. ARCE's dates win; the pliego's fill the ones ARCE
 * lacks (with their badge), and "el pliego indica X" when they differ. The
 * quoting requirements are not here: they are a group of Condiciones. With
 * the conditions still being generated, the pliego's fields say so. Pure.
 */
export function keyDataFacts(arce: ArceKeyData, c: StoredConditions | null, generating = false): KeyFact[] {
  const out: KeyFact[] = []
  const add = (fact: Omit<KeyFact, 'unverified' | 'note' | 'citation'> & Partial<Pick<KeyFact, 'note' | 'citation' | 'unverified'>>) =>
    out.push({ citation: null, note: null, unverified: fact.citation?.valueVerified === false, ...fact })
  const pending = (key: string, label: string) => {
    if (generating) add({ key, label, value: PENDING_TEXT, pending: true })
  }
  const d = c?.dates
  const q = c?.quoting

  // An ARCE date that wins over the pliego's (which fills it when ARCE has none).
  const dated = (key: string, label: string, arceValue: string | null, pliego: { value: string; citation: Citation } | null | undefined) => {
    const r = reconcileOpening(arceValue, pliego ?? null)
    if (!r) return false
    add({
      key,
      label,
      value: formatWallIso(r.value),
      citation: r.source === 'PLIEGO' && pliego ? pliego.citation : null,
      note: r.pliegoValue ? `el pliego indica ${formatWallIso(r.pliegoValue)}` : null,
    })
    return true
  }

  if (arce.publicationDate) add({ key: 'publication', label: 'Publicación', value: arce.publicationDate })
  if (!dated('questions', 'Consultas hasta', arce.clarifications, d?.questionsDeadline) && !c) pending('questions', 'Consultas hasta')
  if (arce.prorrogas) add({ key: 'prorrogas', label: 'Prórrogas hasta', value: formatWallIso(arce.prorrogas) })
  const visit = d?.siteVisit ? visitView(d.siteVisit.value, d.siteVisit.citation) : null
  if (d?.siteVisit && visit) {
    // AJUSTES1: a visit with no date is its schedule text, never struck; a date keeps its schedule.
    add({
      key: 'visit',
      label: 'Visita',
      value: visit.kind === 'text' ? visit.text : visitDateText(visit),
      citation: d.siteVisit.citation,
      unverified: visit.kind === 'date' && visit.unverified,
    })
  } else if (!c) pending('visit', 'Visita')
  if (arce.closing) add({ key: 'closing', label: 'Cierre (recepción de ofertas)', value: formatWallIso(arce.closing) })
  dated('opening', 'Apertura', arce.opening, d?.opening)

  if (c?.quotingMissing) {
    add({ key: 'currency', label: 'Moneda / IVA', value: QUOTING_MISSING_TEXT, pending: true })
  } else if (q && (q.currency || q.vatBasis)) {
    const value = [q.currency && CURRENCY_LABEL[q.currency.value], q.vatBasis && VAT_LABEL[q.vatBasis.value]].filter(Boolean).join(' · ')
    add({ key: 'currency', label: 'Moneda / IVA', value, citation: (q.vatBasis ?? q.currency)?.citation ?? null })
  } else if (!c) pending('currency', 'Moneda / IVA')
  if (q?.partialItemsAllowed) {
    add({
      key: 'partial',
      label: 'Cotización parcial',
      value: q.partialItemsAllowed.value ? 'Permitida' : 'No: todos los ítems',
      citation: q.partialItemsAllowed.citation,
    })
  } else if (!c) pending('partial', 'Cotización parcial')
  if (d?.offerValidityDays) {
    add({ key: 'validity', label: 'Mantenimiento de oferta', value: `${d.offerValidityDays.value} días`, citation: d.offerValidityDays.citation })
  } else if (!c) pending('validity', 'Mantenimiento de oferta')
  if (d?.deliveryMaxDays) add({ key: 'delivery', label: 'Plazo de entrega', value: `${d.deliveryMaxDays.value} días`, citation: d.deliveryMaxDays.citation })
  if (q?.maxPrice) add({ key: 'max', label: 'Precio máximo', value: q.maxPrice.value, citation: q.maxPrice.citation })
  if (q?.priceAdjustment) add({ key: 'adjustment', label: 'Ajuste de precios', value: q.priceAdjustment.value, citation: q.priceAdjustment.citation })

  if (arce.electronic !== null) add({ key: 'electronic', label: 'Apertura electrónica', value: arce.electronic ? 'Sí' : 'No' })
  const contact = [arce.contactName, arce.contactPhone, arce.contactEmail].filter(Boolean).join(' · ')
  if (contact) add({ key: 'contact', label: 'Contacto', value: contact, ...(arce.contactEmail ? { href: `mailto:${arce.contactEmail}` } : {}) })
  if (arce.pliegoUrl) add({ key: 'pliego', label: 'Pliego', value: 'Descargar', href: arce.pliegoUrl })
  return out
}

/** Requirements in view order: excluyentes and obligatorios visible, condicionales and opcionales folded. Pure. */
export function splitRequirements(reqs: readonly Requirement[]): { visible: Requirement[]; folded: Requirement[] } {
  const sorted = [...reqs].sort((a, b) => BADGE_ORDER[requirementBadge(a)] - BADGE_ORDER[requirementBadge(b)])
  const isVisible = (r: Requirement) => {
    const badge = requirementBadge(r)
    return badge === 'EXCLUYENTE' || badge === 'OBLIGATORIO'
  }
  return { visible: sorted.filter(isVisible), folded: sorted.filter((r) => !isVisible(r)) }
}

/** The short summary of a row: v3 overview, or the v2 summary until it is regenerated. */
export function overviewOf(c: Pick<StoredConditions, 'overview' | 'summaryMd'>): { text: string; legacyMarkdown: boolean } {
  if (c.overview) return { text: c.overview, legacyMarkdown: false }
  return { text: c.summaryMd ?? '', legacyMarkdown: true }
}
