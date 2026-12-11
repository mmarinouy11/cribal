import { formatClosingDateTime, formatWallDate } from '@/lib/dates'
import { storedConditionsSchema, type StoredConditions } from './stored'
import type { Citation, Requirement } from './schema'
import { BADGE_ORDER, isQuotingRequirement, reconcileOpening, requirementBadge } from './requirements'
import { trustedValue } from './value-check'

// Reading the stored conditions for the ficha and the AI consumers. Pure.

export type ConditionsStatus = 'PENDING' | 'RUNNING' | 'READY' | 'NO_DOCUMENTS' | 'FAILED'

/** The stored structured data, or null when absent / of another shape. */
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
    d.siteVisit && `Visita: ${trustedValue(d.siteVisit) ? formatWallIso(d.siteVisit.value) : UNVERIFIED}`,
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
  /** Requirements that say the same as this datum (COTIZACION under Moneda / IVA), with their citation. */
  related?: { key: string; title: string; citation: Citation }[]
}

/** What ARCE says about the call, already in the shapes the card shows (wall ISO for dates). */
export interface ArceKeyData {
  publicationDate: string | null
  source: string | null
  /** "Aclaraciones hasta": ARCE's questions deadline. */
  clarifications: string | null
  prorrogas: string | null
  /** "Acto de apertura" only when it differs from the closing (the closing is in the header). */
  actOpening: string | null
  electronic: boolean | null
  contactName: string | null
  contactEmail: string | null
  contactPhone: string | null
  pliegoUrl: string | null
}

export const PENDING_TEXT = 'Generando condiciones del pliego…'
export const QUOTING_MISSING_TEXT = 'No pudimos extraer la forma de cotizar; probá Regenerar'

/**
 * The "Datos clave" card of Detalle: ARCE's data and the pliego's, each datum
 * once. The closing / opening is not here (it is the header's). Questions:
 * ARCE wins, with "el pliego indica X" when the pliego differs. With the
 * conditions still being generated, the pliego's fields say so. Pure.
 */
export function keyDataFacts(arce: ArceKeyData, c: StoredConditions | null, generating = false): KeyFact[] {
  const out: KeyFact[] = []
  const add = (fact: Omit<KeyFact, 'unverified' | 'note' | 'citation'> & Partial<Pick<KeyFact, 'note' | 'citation'>>) =>
    out.push({ citation: null, note: null, ...fact, unverified: fact.citation?.valueVerified === false })
  const pending = (key: string, label: string) => {
    if (generating) add({ key, label, value: PENDING_TEXT, pending: true })
  }
  const d = c?.dates
  const q = c?.quoting
  const quotingReqs = c ? c.requirements.filter(isQuotingRequirement) : []

  if (arce.publicationDate) add({ key: 'publication', label: 'Fecha de publicación', value: arce.publicationDate })
  if (arce.source) add({ key: 'source', label: 'Fuente', value: arce.source })

  const questions = reconcileOpening(arce.clarifications, d?.questionsDeadline ?? null)
  if (questions) {
    add({
      key: 'questions',
      label: 'Consultas hasta',
      value: formatWallIso(questions.value),
      citation: questions.source === 'PLIEGO' && d?.questionsDeadline ? d.questionsDeadline.citation : null,
      note: questions.pliegoValue ? `el pliego indica ${formatWallIso(questions.pliegoValue)}` : null,
    })
  } else if (!c) pending('questions', 'Consultas hasta')

  if (d?.siteVisit) add({ key: 'visit', label: 'Visita', value: formatWallIso(d.siteVisit.value), citation: d.siteVisit.citation })
  else if (!c) pending('visit', 'Visita')
  if (c?.quotingMissing) {
    add({ key: 'currency', label: 'Moneda / IVA', value: QUOTING_MISSING_TEXT, pending: true })
  } else if (q && (q.currency || q.vatBasis)) {
    const value = [q.currency && CURRENCY_LABEL[q.currency.value], q.vatBasis && VAT_LABEL[q.vatBasis.value]].filter(Boolean).join(' · ')
    add({ key: 'currency', label: 'Moneda / IVA', value, citation: (q.vatBasis ?? q.currency)?.citation ?? null })
  } else if (c && quotingReqs.length) {
    add({ key: 'currency', label: 'Moneda / IVA', value: quotingReqs[0].title, citation: quotingReqs[0].citation })
  } else if (!c) pending('currency', 'Moneda / IVA')
  // The quoting requirements live here, under Moneda / IVA ("Ver cita" of each).
  const currencyFact = out.find((f) => f.key === 'currency')
  if (currencyFact && quotingReqs.length) {
    currencyFact.related = quotingReqs.map((r) => ({ key: r.key, title: r.title, citation: r.citation }))
  }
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

  if (arce.prorrogas) add({ key: 'prorrogas', label: 'Prórrogas hasta', value: formatWallIso(arce.prorrogas) })
  if (arce.actOpening) add({ key: 'act-opening', label: 'Acto de apertura', value: formatWallIso(arce.actOpening) })
  if (arce.electronic !== null) add({ key: 'electronic', label: 'Apertura electrónica', value: arce.electronic ? 'Sí' : 'No' })
  const contact = [arce.contactName, arce.contactPhone].filter(Boolean).join(' · ')
  if (contact) add({ key: 'contact', label: 'Contacto', value: contact })
  if (arce.contactEmail) add({ key: 'email', label: 'Email', value: arce.contactEmail, href: `mailto:${arce.contactEmail}` })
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
