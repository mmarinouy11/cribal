import { getBusinessDaysUntilClosing } from '@/lib/urgency-utils'

// MAIL1.2: when the daily digest is worth an e-mail ("rule B"). It goes out
// only when something in it calls for action — a new relevant opportunity, a
// call worked on closing within 2 business days, or a new opening record /
// adjudication. Other new tenders, niches, gestiones and closings further away
// never send it on their own, but are still shown when it goes out. Pure.
//
// MAIL1.3: a company that turned on "Enviar el resumen diario aunque no haya
// nada urgente" (emailOnlyWhenRelevant = false) gets it whenever ANY section
// has content ("always_on"); an empty digest is never sent.

export type DigestTrigger = 'relevant' | 'closing_soon' | 'results' | 'always_on'

/** "Próximos cierres" within this many business days send the digest ("cierra mañana" is 1). */
export const CLOSING_SOON_BUSINESS_DAYS = 2

/** What the company's digest would carry (the same data it is built from). */
export interface DigestRuleInput {
  /** "Relevantes para postular". */
  relevant: number
  /** "Otros llamados nuevos". */
  others: number
  niches: number
  /** "Gestiones que vencen". */
  gestiones: number
  /** "Resultados": opening records and adjudications of calls the company follows. */
  results: number
  /** Closing dates of the "Próximos cierres" items (Montevideo wall time). */
  closings: readonly Date[]
  now: Date
  /** "Enviar el resumen diario aunque no haya nada urgente" (CompanyConfig.emailOnlyWhenRelevant = false). */
  alwaysOn?: boolean
}

export interface DigestDecision {
  send: boolean
  reasons: DigestTrigger[]
}

/** Whether a "Próximos cierres" item closes within CLOSING_SOON_BUSINESS_DAYS business days. */
export function closesSoon(closing: Date, now: Date): boolean {
  return getBusinessDaysUntilClosing(closing, now) <= CLOSING_SOON_BUSINESS_DAYS
}

export function shouldSendDigest(data: DigestRuleInput): DigestDecision {
  const reasons: DigestTrigger[] = []
  if (data.relevant > 0) reasons.push('relevant')
  if (data.closings.some((c) => closesSoon(c, data.now))) reasons.push('closing_soon')
  if (data.results > 0) reasons.push('results')
  // always_on is the reason only when rule B alone would not have sent it.
  if (reasons.length === 0 && data.alwaysOn && hasContent(data)) reasons.push('always_on')
  return { send: reasons.length > 0, reasons }
}

/** Whether any section of the digest would show something. */
export function hasContent(data: DigestRuleInput): boolean {
  return (
    data.relevant + data.others + data.niches + data.gestiones + data.results > 0 || data.closings.length > 0
  )
}

/** "5c956c23" — the first 8 characters of a company id, for the logs. */
export function shortId(id: string): string {
  return id.slice(0, 8)
}

/** "[digest] send company=5c956c23 triggers=relevant,closing_soon". */
export function digestSendLogLine(companyId: string, decision: DigestDecision): string {
  return `[digest] send company=${shortId(companyId)} triggers=${decision.reasons.join(',')}`
}

/**
 * "[digest] skip company=5c956c23 reason=no_trigger (otros=2, nichos=1, cierres>2d=1)";
 * "reason=empty" when the company has "always" on but there is nothing to show.
 */
export function digestSkipLogLine(companyId: string, data: DigestRuleInput): string {
  if (data.alwaysOn) return `[digest] skip company=${shortId(companyId)} reason=empty (always_on sin contenido)`
  const far = data.closings.filter((c) => !closesSoon(c, data.now)).length
  return `[digest] skip company=${shortId(companyId)} reason=no_trigger (otros=${data.others}, nichos=${data.niches}, cierres>${CLOSING_SOON_BUSINESS_DAYS}d=${far})`
}

/** "sí (relevant, results)" / "no (sin disparadores)" — for mail:preview. */
export function decisionLabel(decision: DigestDecision): string {
  return decision.send ? `sí (${decision.reasons.join(', ')})` : 'no (sin disparadores)'
}

/** Same, knowing the input: an always-on company with nothing to show reads "no (sin contenido)". */
export function decisionLabelFor(decision: DigestDecision, data: DigestRuleInput): string {
  return !decision.send && data.alwaysOn ? 'no (sin contenido)' : decisionLabel(decision)
}
