'use server'

import { revalidatePath } from 'next/cache'
import { getRequestContext } from '@/lib/authz/request-context'
import { opportunityScope } from '@/lib/authz/records'
import { enrichOpportunity } from '@/lib/scraper/enricher'

export async function triggerEnrichment(opportunityId: string): Promise<void> {
  const scope = await opportunityScope(await getRequestContext(), opportunityId, 'MANAGE_COMPANY')
  if (!scope) throw new Error('No autorizado')

  // Deliberate user action — await it so the refreshed page shows fresh data.
  await enrichOpportunity(scope, opportunityId)

  revalidatePath(`/oportunidades/${opportunityId}`)
}
