import { type Opportunity } from '@prisma/client'
import { prisma } from '@/lib/db/prisma'
import { montevideoToday, addCivilDays } from '@/lib/dates'
import { OPEN_STATUSES } from '@/lib/opportunities/active'
import { getBusinessDaysUntilClosing } from '@/lib/urgency-utils'

// Re-export the client-safe helpers so server callers can keep importing them here.
export {
  getBusinessDaysUntilClosing,
  urgencyLevel,
  URGENCY_META,
  URGENCY_LEGEND,
  type UrgencyKey,
} from '@/lib/urgency-utils'

/**
 * Opportunities that are still open (NUEVA/REVISANDO/RELEVANTE) and close within
 * the next 5 business days, ordered by closing date ascending.
 */
export async function getUrgentOpportunities(companyId: string, now: Date = new Date()): Promise<Opportunity[]> {
  // Over-fetch by Montevideo calendar days, then narrow to 5 business days precisely.
  const today = montevideoToday(now)
  const candidates = await prisma.opportunity.findMany({
    where: {
      companyId,
      source: { not: 'onboarding' },
      status: { in: OPEN_STATUSES },
      closingDate: { gte: today, lte: addCivilDays(today, 10) },
    },
    orderBy: { closingDate: 'asc' },
  })

  return candidates.filter(
    (opp) => opp.closingDate !== null && getBusinessDaysUntilClosing(opp.closingDate, now) <= 5
  )
}
