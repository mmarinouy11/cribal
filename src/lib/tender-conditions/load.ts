import { prisma } from '@/lib/db/prisma'
import { parseConditions, type ConditionsAnalysis } from '@/lib/conditions'
import { arceTenderId } from '@/lib/opportunities/closing-evidence'
import { conditionsPromptText, readStoredConditions, usableConditions, type ConditionsStatus } from './view'
import type { StoredConditions } from './stored'
import { applyArceDates, type ArceDates } from './arce-dates'
import { wallIsoOf } from './requirements'

// Reading the shared conditions of an opportunity's call (tender_conditions is
// global: one row per call, shared by every company that follows it).

export interface TenderConditionsState {
  tenderId: string
  status: ConditionsStatus
  /** Present when READY, and kept while a regeneration runs or after it failed. */
  conditions: StoredConditions | null
  error: string | null
  attempts: number
  generatedAt: Date | null
}

interface OpportunityRef {
  externalId: string | null
  opportunityId: string
  /** ARCE's dates (when given, the pliego's dates are reconciled with them). */
  closingDate?: Date | null
  openingDate?: Date | null
}

/** ARCE's closing / opening of an opportunity, as wall ISO (the opening is the closing when ARCE has none). */
export function arceDatesOf(opportunity: Pick<OpportunityRef, 'closingDate' | 'openingDate'>): ArceDates {
  const closing = opportunity.closingDate ? wallIsoOf(opportunity.closingDate) : null
  const opening = opportunity.openingDate ? wallIsoOf(opportunity.openingDate) : closing
  return { closing, opening }
}

export async function loadTenderConditions(opportunity: OpportunityRef): Promise<TenderConditionsState | null> {
  const tenderId = arceTenderId(opportunity)
  const row = await prisma.tenderConditions.findUnique({ where: { globalTenderId: tenderId } })
  if (!row) return null
  return {
    tenderId,
    status: row.status as ConditionsStatus,
    conditions: (() => {
      const stored = readStoredConditions(row.data)
      // ARCE's dates win (read time, so a prórroga moves the pliego's relative deadlines too).
      return stored && (opportunity.closingDate || opportunity.openingDate) ? applyArceDates(stored, arceDatesOf(opportunity)) : stored
    })(),
    error: row.error,
    attempts: row.attempts,
    generatedAt: row.generatedAt,
  }
}

/**
 * The pliego conditions for an AI prompt: the shared extraction as text when it
 * is READY, else the opportunity's own earlier analysis (or null).
 */
export async function conditionsForPrompt(
  opportunity: OpportunityRef & { conditionsAnalysis: unknown }
): Promise<ConditionsAnalysis | string | null> {
  try {
    const state = await loadTenderConditions(opportunity)
    const usable = usableConditions(state)
    if (usable) return conditionsPromptText(usable)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    console.error(`[CRIBAL][CONDICIONES] No se pudieron leer las condiciones: ${message}`)
  }
  return parseConditions(opportunity.conditionsAnalysis)
}
