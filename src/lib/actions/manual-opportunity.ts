'use server'

import { revalidatePath } from 'next/cache'
import { prisma } from '@/lib/db/prisma'
import { getActiveCompanyScope, getRequestContext } from '@/lib/authz/request-context'
import { runAction, type ActionResult } from '@/lib/authz/action-result'
import { addManualOpportunity, type ManualAddOutcome } from '@/lib/opportunities/manual-add'
import { manualAddDeps } from '@/lib/opportunities/manual-add-store'

/**
 * OPP-MANUAL: add an ARCE call to the active company by hand, from its number
 * or its comprasestatales link. Returns what happened (created, already
 * followed, or why it was refused) for the modal to show.
 */
export async function addArceTenderManually(input: string): Promise<ActionResult<ManualAddOutcome>> {
  return runAction(async () => {
    const scope = await getActiveCompanyScope(await getRequestContext(), 'MANAGE_COMPANY')
    const company = await prisma.companyConfig.findUniqueOrThrow({
      where: { id: scope.companyId },
      select: { minimumScore: true },
    })
    const outcome = await addManualOpportunity(scope.companyId, String(input ?? ''), company.minimumScore, manualAddDeps(scope))
    if (outcome.kind === 'created') {
      revalidatePath('/oportunidades')
      revalidatePath('/tablero')
    }
    return outcome
  })
}
