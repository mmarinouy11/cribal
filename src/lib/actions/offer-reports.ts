'use server'

import { revalidatePath } from 'next/cache'
import { getRequestContext } from '@/lib/authz/request-context'
import { opportunityScope } from '@/lib/authz/records'
import type { CompanyScope } from '@/lib/authz/guards'
import { ActionError, NotFoundError, runAction, type ActionResult } from '@/lib/authz/action-result'
import { setOwnSupplierName } from '@/lib/offer-report/store'

// MKT3b: the offers report a company uploaded (the upload itself is the route
// /api/opportunities/[id]/offer-report, for the file size). Writes need
// MANAGE_COMPANY on the opportunity's company: the guard refuses the admin
// "ver como" view, a read-only plan and the viewer role with the usual
// messages, exactly like "Mi cotización".

async function managedScope(opportunityId: string): Promise<{ scope: CompanyScope; userId: string }> {
  const ctx = await getRequestContext()
  const scope = await opportunityScope(ctx, opportunityId, 'MANAGE_COMPANY')
  if (!scope) throw new NotFoundError('No encontramos esa oportunidad.')
  return { scope, userId: ctx.userId }
}

/** "¿Cuál es tu empresa en este reporte?": a supplier of the report, or null for none. */
export async function chooseOwnSupplier(opportunityId: string, supplierName: string | null): Promise<ActionResult> {
  return runAction(async () => {
    const { scope } = await managedScope(opportunityId)
    const name = supplierName?.trim() || null
    if (!(await setOwnSupplierName(scope, opportunityId, name))) {
      throw new ActionError('INVALID', 'Ese oferente no está en el reporte de esta oportunidad.')
    }
    revalidatePath(`/oportunidades/${opportunityId}`)
  })
}
