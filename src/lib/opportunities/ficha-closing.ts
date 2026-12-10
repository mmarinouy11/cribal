import { isOpportunityClosed } from './active'
import { isClosingToday } from '@/lib/urgency-utils'

// Pure helpers for how the opportunity detail ("ficha") shows the open/closed state
// and the key dates, so the badge and urgency are derived from the closing date
// (Montevideo convention) rather than only the stage-gate reason stored at
// detection time — which stays "open signal" even after the tender closes.

export type FichaOpenState = 'adjudicacion' | 'cerrado' | 'abierto'

/**
 * The badge to show in the ficha:
 * - "adjudicacion": the stage gate already flagged an award/close at detection.
 * - "cerrado": the closing instant is in the past (neutral "Llamado cerrado").
 * - "abierto": closing in the future or unknown (today's green "Llamado abierto").
 * Only the "abierto"/"adjudicacion" states show the stored stage-gate reason; a
 * closed tender must not display the stale "open signal" text as if it were current.
 */
export function fichaOpenState(
  stageGatePassed: boolean | null,
  closingDate: Date | null,
  now: Date = new Date()
): FichaOpenState {
  if (stageGatePassed === false) return 'adjudicacion'
  if (isOpportunityClosed(closingDate, now)) return 'cerrado'
  return 'abierto'
}

/**
 * Whether the ficha shows an urgency badge: never once the closing has passed,
 * nor for a terminal opportunity (isTerminalOpportunity).
 */
export function showUrgency(closingDate: Date | null, now: Date = new Date(), terminal = false): boolean {
  return !terminal && closingDate !== null && !isOpportunityClosed(closingDate, now)
}

/**
 * The text of the prominent "closed" banner shown at the top of the ficha, or null
 * when the call is still open. `closingLabel` is the already-formatted closing date
 * (Montevideo wall time); it is only used for the "cerrado" variant.
 */
export function fichaClosedBannerText(
  openState: FichaOpenState,
  closingLabel: string | null
): string | null {
  if (openState === 'adjudicacion') {
    return 'Este llamado fue adjudicado/cerrado en ARCE. Ya no se pueden presentar ofertas.'
  }
  if (openState === 'cerrado') {
    return closingLabel
      ? `Este llamado cerró el ${closingLabel}. Ya no se pueden presentar ofertas. Lo conservamos como referencia de mercado.`
      : 'Este llamado ya cerró. Ya no se pueden presentar ofertas. Lo conservamos como referencia de mercado.'
  }
  return null
}

/** On a closed ficha the primary CTA ("Procesar") is demoted. */
export function shouldDemotePrimaryCta(openState: FichaOpenState): boolean {
  return openState !== 'abierto'
}

/**
 * Suffix for the "Recepción de ofertas" row: "Cerrado" once the closing passed,
 * "Cierra hoy" when it closes today (never "0 día(s) hábil(es)"), otherwise the
 * business-days countdown (empty when unknown). A terminal opportunity with a
 * future closing gets no countdown (empty). The date itself is rendered
 * separately and always kept.
 */
export function receptionSuffix(
  closingDate: Date | null,
  businessDays: number | null,
  now: Date = new Date(),
  terminal = false
): string {
  if (closingDate === null) return ''
  if (isOpportunityClosed(closingDate, now)) return 'Cerrado'
  if (terminal) return ''
  if (isClosingToday(closingDate, now)) return 'Cierra hoy'
  if (businessDays === null) return ''
  // 0 business days but not today → a non-business day (weekend) closing soon.
  if (businessDays === 0) return 'Cierra pronto'
  return `${businessDays} día(s) hábil(es)`
}
