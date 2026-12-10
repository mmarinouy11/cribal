import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/db/prisma'
import type { TenderItem } from '@/lib/scraper/arce-parser'
import { arceTenderId } from './closing-evidence'
import { resolveOpportunityItems } from './resolve-items'

/**
 * The opportunity's items completed from global_tenders (see
 * resolveOpportunityItems). global_tenders is public, company-independent
 * data, so it is read by ARCE id without a company scope; the opportunity row
 * itself was read through the caller's scope.
 */
export async function loadOpportunityItems(opportunity: {
  externalId: string | null
  opportunityId: string
  tenderItems: Prisma.JsonValue | null
}): Promise<TenderItem[]> {
  const global = await prisma.globalTender.findUnique({
    where: { tenderId: arceTenderId(opportunity) },
    select: { tenderItems: true },
  })
  return resolveOpportunityItems(opportunity.tenderItems, global?.tenderItems ?? null)
}
