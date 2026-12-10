'use server'

import { revalidatePath } from 'next/cache'
import { prisma } from '@/lib/db/prisma'
import { getRequestContext } from '@/lib/authz/request-context'
import { opportunityScope } from '@/lib/authz/records'
import { scopedWhere } from '@/lib/authz/guards'
import { ActionError, NotFoundError, runAction, type ActionResult } from '@/lib/authz/action-result'
import { loadTenderConditions } from '@/lib/tender-conditions/load'
import { isCheckStatus, type CheckStatus } from '@/lib/compliance/checks'

// The compliance checklist (PROP1). Writes need MANAGE_COMPANY on the
// opportunity's company — the same guard as "Mi cotización": it refuses the
// admin "ver como" view, a read-only plan and the viewer role with the usual
// messages.

const MAX_NOTE = 1000

export interface RequirementCheckView {
  requirementKey: string
  status: CheckStatus
  note: string | null
  updatedAt: string
}

export async function setRequirementCheck(
  opportunityId: string,
  input: { requirementKey: string; status: string; note: string }
): Promise<ActionResult<RequirementCheckView>> {
  return runAction(async () => {
    const ctx = await getRequestContext()
    const scope = await opportunityScope(ctx, opportunityId, 'MANAGE_COMPANY')
    if (!scope) throw new NotFoundError('No encontramos esa oportunidad.')
    const opportunity = await prisma.opportunity.findFirst({
      where: scopedWhere(scope, { id: opportunityId }),
      select: { externalId: true, opportunityId: true },
    })
    if (!opportunity) throw new NotFoundError('No encontramos esa oportunidad.')

    if (!isCheckStatus(input.status)) throw new ActionError('INVALID', 'Estado inválido.')
    const note = input.note.trim()
    if (note.length > MAX_NOTE) throw new ActionError('INVALID', `Nota: máximo ${MAX_NOTE} caracteres.`)
    // Only requirements of the call's current conditions.
    const conditions = await loadTenderConditions(opportunity)
    if (!conditions?.conditions?.requirements.some((r) => r.key === input.requirementKey)) {
      throw new ActionError('INVALID', 'Ese requisito no está en las condiciones del pliego.')
    }

    const data = { status: input.status, note: note || null, updatedById: ctx.userId }
    const row = await prisma.requirementCheck.upsert({
      where: { opportunityId_requirementKey: { opportunityId, requirementKey: input.requirementKey } },
      create: { ...data, companyId: scope.companyId, opportunityId, requirementKey: input.requirementKey },
      update: data,
      select: { requirementKey: true, status: true, note: true, updatedAt: true },
    })
    revalidatePath(`/oportunidades/${opportunityId}`)
    return { requirementKey: row.requirementKey, status: input.status, note: row.note, updatedAt: row.updatedAt.toISOString() }
  })
}
