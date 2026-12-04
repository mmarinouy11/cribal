'use server'

import { revalidatePath } from 'next/cache'
import { getRequestContext } from '@/lib/authz/request-context'
import { opportunityScope } from '@/lib/authz/records'
import { enrichOpportunity } from '@/lib/scraper/enricher'
import { NotFoundError, runAction, type ActionResult } from '@/lib/authz/action-result'

export async function triggerEnrichment(opportunityId: string): Promise<ActionResult> {
  return runAction(async () => {
    const scope = await opportunityScope(await getRequestContext(), opportunityId, 'MANAGE_COMPANY')
    if (!scope) throw new NotFoundError('No encontramos esa oportunidad.')

    // Deliberate user action — await it so the refreshed page shows fresh data.
    await enrichOpportunity(scope, opportunityId)

    revalidatePath(`/oportunidades/${opportunityId}`)
  })
}
