import { prisma } from '@/lib/db/prisma'
import { scopedWhere, type CompanyScope } from '@/lib/authz/guards'
import { matchOwnSupplier, type OwnSupplierMatch } from './own'
import type { OfferReport } from './parse'

// MKT3b: the uploaded offers report in the database, always through the
// company's scope (offer_reports / offer_report_lines are tenant data).
// Callers authorize first (MANAGE_COMPANY on the opportunity's company).

/** Replace the opportunity's report (delete the previous one and create this one, in one transaction). */
export async function saveOfferReport(input: {
  scope: CompanyScope
  opportunityId: string
  userId: string
  fileName: string
  report: OfferReport
  legalName: string | null
  /** The company's name in Cribal: tried when the razón social matches no supplier. */
  companyName?: string | null
}): Promise<{ reportId: string; own: OwnSupplierMatch }> {
  const { scope, opportunityId, report } = input
  const suppliers = report.items.flatMap((i) => i.offers.map((o) => o.supplierName))
  const byLegalName = matchOwnSupplier(input.legalName, suppliers)
  const own = byLegalName.kind === 'none' && input.companyName ? matchOwnSupplier(input.companyName, suppliers) : byLegalName
  const ownName = own.kind === 'match' ? own.supplierName : null
  const reportId = await prisma.$transaction(async (tx) => {
    await tx.offerReport.deleteMany({ where: scopedWhere(scope, { opportunityId }) })
    const created = await tx.offerReport.create({
      data: {
        companyId: scope.companyId,
        opportunityId,
        fileName: input.fileName.slice(0, 255),
        uploadedById: input.userId,
        ownSupplierName: ownName,
        itemsCount: report.items.length,
        offersCount: report.offersCount,
      },
      select: { id: true },
    })
    await tx.offerReportLine.createMany({
      data: report.items.flatMap((item) =>
        item.offers.map((o) => ({
          companyId: scope.companyId,
          reportId: created.id,
          itemNumber: item.itemNumber,
          articleCode: item.articleCode,
          itemTitle: item.title,
          supplierName: o.supplierName,
          variation: o.variation,
          unitPriceNoTax: o.unitPriceNoTax,
          currency: o.currency,
          quantity: o.quantity,
          tax: o.tax,
          totalWithTax: o.totalWithTax,
          observation: o.observation,
          preference: o.preference,
          submittedAt: o.submittedAt,
          rankInItem: o.rankInItem,
          isOwn: ownName !== null && o.supplierName === ownName,
        }))
      ),
    })
    return created.id
  })
  return { reportId, own }
}

/**
 * Mark which supplier of the report is the company (null: none of them).
 * Returns false when the opportunity has no report or the name is not in it.
 */
export async function setOwnSupplierName(scope: CompanyScope, opportunityId: string, supplierName: string | null): Promise<boolean> {
  const report = await prisma.offerReport.findFirst({ where: scopedWhere(scope, { opportunityId }), select: { id: true } })
  if (!report) return false
  if (supplierName !== null) {
    const exists = await prisma.offerReportLine.count({ where: scopedWhere(scope, { reportId: report.id, supplierName }) })
    if (exists === 0) return false
  }
  await prisma.$transaction([
    prisma.offerReport.update({ where: { id: report.id }, data: { ownSupplierName: supplierName } }),
    prisma.offerReportLine.updateMany({ where: scopedWhere(scope, { reportId: report.id }), data: { isOwn: false } }),
    ...(supplierName === null
      ? []
      : [prisma.offerReportLine.updateMany({ where: scopedWhere(scope, { reportId: report.id, supplierName }), data: { isOwn: true } })]),
  ])
  return true
}

/** Delete the opportunity's report (its lines cascade). */
export async function deleteOfferReport(scope: CompanyScope, opportunityId: string): Promise<number> {
  const { count } = await prisma.offerReport.deleteMany({ where: scopedWhere(scope, { opportunityId }) })
  return count
}
