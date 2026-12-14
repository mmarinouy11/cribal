import { prisma } from '@/lib/db/prisma'
import { scopedWhere, type CompanyScope } from '@/lib/authz/guards'
import type { OfferLine } from './view'

// MKT3b: the company's uploaded offers report for one opportunity, read
// through its scope, as plain values that can cross to client components.

export interface OfferReportData {
  fileName: string
  ownSupplierName: string | null
  itemsCount: number
  offersCount: number
  uploadedBy: string | null
  /** "14/12" (Montevideo). */
  uploadedOn: string
  lines: OfferLine[]
}

const DAY_MONTH = new Intl.DateTimeFormat('es-UY', { timeZone: 'America/Montevideo', day: '2-digit', month: '2-digit' })

export async function loadOfferReport(scope: CompanyScope, opportunityId: string): Promise<OfferReportData | null> {
  const report = await prisma.offerReport.findFirst({
    where: scopedWhere(scope, { opportunityId }),
    select: {
      id: true,
      fileName: true,
      ownSupplierName: true,
      itemsCount: true,
      offersCount: true,
      createdAt: true,
      uploadedBy: { select: { name: true, email: true } },
    },
  })
  if (!report) return null
  const rows = await prisma.offerReportLine.findMany({
    where: scopedWhere(scope, { reportId: report.id }),
    orderBy: [{ itemNumber: 'asc' }, { rankInItem: 'asc' }, { supplierName: 'asc' }],
  })
  return {
    fileName: report.fileName,
    ownSupplierName: report.ownSupplierName,
    itemsCount: report.itemsCount,
    offersCount: report.offersCount,
    uploadedBy: report.uploadedBy ? report.uploadedBy.name || report.uploadedBy.email : null,
    uploadedOn: DAY_MONTH.format(report.createdAt),
    lines: rows.map((r) => ({
      itemNumber: r.itemNumber,
      articleCode: r.articleCode,
      itemTitle: r.itemTitle,
      supplierName: r.supplierName,
      variation: r.variation,
      unitPriceNoTax: r.unitPriceNoTax === null ? null : Number(r.unitPriceNoTax),
      currency: r.currency,
      quantity: r.quantity,
      tax: r.tax,
      totalWithTax: r.totalWithTax === null ? null : Number(r.totalWithTax),
      observation: r.observation,
      preference: r.preference,
      rankInItem: r.rankInItem,
      isOwn: r.isOwn,
    })),
  }
}
