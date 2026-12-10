import { formatClosingDateTime, formatWallDate } from '@/lib/dates'
import { storedConditionsSchema, type StoredConditions } from './stored'
import type { Requirement } from './schema'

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
export function conditionsPromptText(c: StoredConditions): string {
  const lines: string[] = ['Resumen:', c.summaryMd.trim()]
  const q = c.quoting
  const quoting = [
    q.currency && `Moneda: ${CURRENCY_LABEL[q.currency.value]}`,
    q.vatBasis && `IVA: ${VAT_LABEL[q.vatBasis.value]}`,
    q.partialItemsAllowed && `Cotización parcial: ${q.partialItemsAllowed.value ? 'permitida' : 'no permitida'}`,
    q.maxPrice && `Precio máximo: ${q.maxPrice.value}`,
    q.priceAdjustment && `Ajuste de precios: ${q.priceAdjustment.value}`,
  ].filter(Boolean)
  if (quoting.length) lines.push('Cómo cotizar:', ...quoting.map((l) => `- ${l}`))
  const d = c.dates
  const dates = [
    d.siteVisit && `Visita: ${formatWallIso(d.siteVisit.value)}`,
    d.questionsDeadline && `Consultas hasta: ${formatWallIso(d.questionsDeadline.value)}`,
    d.opening && `Apertura: ${formatWallIso(d.opening.value)}`,
    d.deliveryMaxDays && `Plazo máximo de entrega: ${d.deliveryMaxDays.value} días`,
    d.offerValidityDays && `Mantenimiento de oferta: ${d.offerValidityDays.value} días`,
  ].filter(Boolean)
  if (dates.length) lines.push('Fechas clave:', ...dates.map((l) => `- ${l}`))
  if (c.requirementsMissing) {
    lines.push('Requisitos: no se pudieron extraer; no afirmes qué requisitos pide el pliego.')
  } else if (c.requirements.length) {
    lines.push('Requisitos:')
    for (const r of c.requirements) {
      const flags = [r.exclusionary ? 'excluyente' : null, r.mandatory ? 'obligatorio' : 'opcional'].filter(Boolean)
      lines.push(`- ${r.title} (${flags.join(', ')})${r.detail ? `: ${r.detail}` : ''}`)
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
