import { OpportunityStatus, type Opportunity } from '@prisma/client'
import { prisma } from '@/lib/db/prisma'
import { isCheckStatus } from '@/lib/compliance/checks'
import { opportunityShortRef } from '@/lib/opportunities/opportunity-labels'
import { loadTenderConditions } from '@/lib/tender-conditions/load'
import { usableConditions } from '@/lib/tender-conditions/view'
import { wallIsoOf } from '@/lib/tender-conditions/requirements'
import type { CheckStatus } from '@/lib/compliance/checks'
import type { GestionSource } from './gestiones'

/** The statuses of a call being worked on (the e-mails' reminders are for these only). */
export const WORKING_STATUSES: OpportunityStatus[] = [OpportunityStatus.PROCESANDO, OpportunityStatus.PENDIENTE_RESPUESTA]

/**
 * The calls a company is working on, with their conditions as shown (reconciled
 * with ARCE) and the company's marks. Company-scoped (explicit companyId).
 */
export async function loadGestionSources(companyId: string, opportunities?: readonly Opportunity[]): Promise<GestionSource[]> {
  const opps =
    opportunities ??
    (await prisma.opportunity.findMany({
      where: { companyId, source: { not: 'onboarding' }, status: { in: WORKING_STATUSES } },
    }))
  if (opps.length === 0) return []
  const rows = await prisma.requirementCheck.findMany({
    where: { companyId, opportunityId: { in: opps.map((o) => o.id) } },
    select: { opportunityId: true, requirementKey: true, status: true },
  })
  const checksOf = new Map<string, Map<string, { status: CheckStatus }>>()
  for (const r of rows) {
    if (!isCheckStatus(r.status)) continue
    const m = checksOf.get(r.opportunityId) ?? new Map<string, { status: CheckStatus }>()
    m.set(r.requirementKey, { status: r.status })
    checksOf.set(r.opportunityId, m)
  }
  const out: GestionSource[] = []
  for (const opp of opps) {
    const conditions = usableConditions(await loadTenderConditions(opp).catch(() => null))
    if (!conditions) continue
    out.push({
      opportunityId: opp.id,
      ref: opportunityShortRef(opp),
      conditions,
      checks: checksOf.get(opp.id) ?? new Map(),
      arceClarifications: opp.clarificationsDate ? wallIsoOf(opp.clarificationsDate) : null,
      closing: opp.closingDate ? wallIsoOf(opp.closingDate) : null,
    })
  }
  return out
}
