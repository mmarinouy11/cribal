'use server'

import { revalidatePath } from 'next/cache'
import { prisma } from '@/lib/db/prisma'
import { getRequestContext } from '@/lib/authz/request-context'
import { opportunityScope } from '@/lib/authz/records'
import { scopedWhere, type CompanyScope } from '@/lib/authz/guards'
import { ActionError, NotFoundError, runAction, type ActionResult } from '@/lib/authz/action-result'
import { loadOpportunityItems } from '@/lib/opportunities/load-items'
import { loadOfferReport } from '@/lib/offer-report/load'
import { deleteOfferReport, setOwnSupplierName } from '@/lib/offer-report/store'
import { quoteFillPlan, summarizeItems } from '@/lib/offer-report/view'
import { recomputeOutcome } from '@/lib/award-followup/results'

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
    await recomputeOutcome(scope.companyId, opportunityId)
    revalidatePath(`/oportunidades/${opportunityId}`)
  })
}

/** "Eliminar": the report and its offers (the quote is not touched). */
export async function removeOfferReport(opportunityId: string): Promise<ActionResult> {
  return runAction(async () => {
    const { scope } = await managedScope(opportunityId)
    await deleteOfferReport(scope, opportunityId)
    await recomputeOutcome(scope.companyId, opportunityId)
    revalidatePath(`/oportunidades/${opportunityId}`)
  })
}

/**
 * "Completar Mi cotización con tus precios del reporte": the company's unit
 * price (without tax), currency and IVA from its own offers, only on items
 * with no price yet — a line with a price is never overwritten, even if it was
 * typed while the confirmation was open. Returns how many items were filled.
 */
export async function fillQuoteFromReport(opportunityId: string): Promise<ActionResult<{ filled: number }>> {
  return runAction(async () => {
    const { scope, userId } = await managedScope(opportunityId)
    const [report, opportunity, quote] = await Promise.all([
      loadOfferReport(scope, opportunityId),
      prisma.opportunity.findFirst({
        where: scopedWhere(scope, { id: opportunityId }),
        select: { externalId: true, opportunityId: true, tenderItems: true },
      }),
      prisma.quoteLine.findMany({ where: scopedWhere(scope, { opportunityId }), select: { itemNumber: true, unitPrice: true } }),
    ])
    if (!opportunity) throw new NotFoundError('No encontramos esa oportunidad.')
    if (!report) throw new ActionError('INVALID', 'Esta oportunidad no tiene un reporte de ofertas.')
    if (!report.ownSupplierName) throw new ActionError('INVALID', 'Primero elegí cuál es tu empresa en el reporte.')
    const plan = quoteFillPlan(
      summarizeItems(report.lines),
      await loadOpportunityItems(opportunity),
      quote.map((l) => ({ itemNumber: l.itemNumber, unitPrice: l.unitPrice === null ? null : Number(l.unitPrice) }))
    )
    const existing = new Set(quote.map((l) => l.itemNumber))
    let filled = 0
    await prisma.$transaction(async (tx) => {
      for (const p of plan) {
        const data = { unitPrice: p.unitPrice, currency: p.currency, ivaRate: p.ivaRate, updatedById: userId }
        if (existing.has(p.itemNumber)) {
          // Only while it is still empty (brand / model / note are kept).
          const { count } = await tx.quoteLine.updateMany({
            where: scopedWhere(scope, { opportunityId, itemNumber: p.itemNumber, unitPrice: null }),
            data,
          })
          filled += count
        } else {
          const { count } = await tx.quoteLine.createMany({
            data: [{ ...data, companyId: scope.companyId, opportunityId, itemNumber: p.itemNumber, articleCode: p.articleCode }],
            skipDuplicates: true,
          })
          filled += count
        }
      }
    })
    revalidatePath(`/oportunidades/${opportunityId}`)
    return { filled }
  })
}
