import { getBusinessDaysUntilClosing } from '@/lib/urgency-utils'

// MAIL1.2: when the daily digest is worth an e-mail ("rule B"). It goes out
// only when something in it calls for action — a new relevant opportunity, a
// call worked on closing within 2 business days, or a new opening record /
// adjudication. Other new tenders, niches, gestiones and closings further away
// never send it on their own, but are still shown when it goes out. Pure.

export type DigestTrigger = 'relevant' | 'closing_soon' | 'results'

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
  return { send: reasons.length > 0, reasons }
}

/** "5c956c23" — the first 8 characters of a company id, for the logs. */
export function shortId(id: string): string {
  return id.slice(0, 8)
}

/** "[digest] send company=5c956c23 triggers=relevant,closing_soon". */
export function digestSendLogLine(companyId: string, decision: DigestDecision): string {
  return `[digest] send company=${shortId(companyId)} triggers=${decision.reasons.join(',')}`
}

/** "[digest] skip company=5c956c23 reason=no_trigger (otros=2, nichos=1, cierres>2d=1)". */
export function digestSkipLogLine(companyId: string, data: DigestRuleInput): string {
  const far = data.closings.filter((c) => !closesSoon(c, data.now)).length
  return `[digest] skip company=${shortId(companyId)} reason=no_trigger (otros=${data.others}, nichos=${data.niches}, cierres>${CLOSING_SOON_BUSINESS_DAYS}d=${far})`
}

/** "sí (relevant, results)" / "no (sin disparadores)" — for mail:preview. */
export function decisionLabel(decision: DigestDecision): string {
  return decision.send ? `sí (${decision.reasons.join(', ')})` : 'no (sin disparadores)'
}
