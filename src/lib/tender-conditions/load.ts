import { prisma } from '@/lib/db/prisma'
import { parseConditions, type ConditionsAnalysis } from '@/lib/conditions'
import { arceTenderId } from '@/lib/opportunities/closing-evidence'
import { conditionsPromptText, readStoredConditions, usableConditions, type ConditionsStatus } from './view'
import type { StoredConditions } from './stored'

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
}

export async function loadTenderConditions(opportunity: OpportunityRef): Promise<TenderConditionsState | null> {
  const tenderId = arceTenderId(opportunity)
  const row = await prisma.tenderConditions.findUnique({ where: { globalTenderId: tenderId } })
  if (!row) return null
  return {
    tenderId,
    status: row.status as ConditionsStatus,
    conditions: readStoredConditions(row.data),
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
