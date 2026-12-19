'use server'

import { revalidatePath } from 'next/cache'
import { prisma } from '@/lib/db/prisma'
import { getActiveCompanyScope, getRequestContext } from '@/lib/authz/request-context'
import { runAction, type ActionResult } from '@/lib/authz/action-result'
import { addManualOpportunity, type ClosedAnswer, type ManualAddOutcome } from '@/lib/opportunities/manual-add'
import { manualAddDeps } from '@/lib/opportunities/manual-add-store'

/**
 * OPP-MANUAL: add an ARCE call to the active company by hand, from its number
 * or its comprasestatales link. Returns what happened (created, already
 * followed, closed and waiting for "¿Te presentaste?", or why it was refused)
 * for the modal to show. OPP-MANUAL2: `closedAnswer` adds a closed call.
 */
export async function addArceTenderManually(
  input: string,
  closedAnswer: ClosedAnswer | null = null
): Promise<ActionResult<ManualAddOutcome>> {
  return runAction(async () => {
    const scope = await getActiveCompanyScope(await getRequestContext(), 'MANAGE_COMPANY')
    const company = await prisma.companyConfig.findUniqueOrThrow({
      where: { id: scope.companyId },
      select: { minimumScore: true },
    })
    const answer: ClosedAnswer | null = closedAnswer === 'BID' || closedAnswer === 'NO_BID' ? closedAnswer : null
    const outcome = await addManualOpportunity(scope.companyId, String(input ?? ''), company.minimumScore, manualAddDeps(scope), {
      closedAnswer: answer,
    })
    if (outcome.kind === 'created') {
      revalidatePath('/oportunidades')
      revalidatePath('/tablero')
    }
    return outcome
  })
}
