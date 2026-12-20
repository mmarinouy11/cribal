import { prisma } from '@/lib/db/prisma'

// Which items the company offered on, from evidence only: its quote lines in
// Cribal with a price, and its own lines in the offers report it uploaded
// (MKT3b: the supplier chosen as the company, matched by its razón social at
// upload or picked by the user). The published opening record lists offerers
// per call, not per item, so it says THAT the company bid, never which items.
// Null = no source says which items (no priced quote, no report with the
// company in it). Pure, plus a loader.

export interface BidEvidenceInput {
  quote: readonly { itemNumber: number; unitPrice: number | null }[]
  report: { ownSupplierName: string | null; lines: readonly { itemNumber: number; supplierName: string }[] } | null
}

/** The items the company offered on, or null when no source says which. Pure. */
export function bidItemsFrom(input: BidEvidenceInput): Set<number> | null {
  const items = new Set<number>()
  let known = false
  const priced = input.quote.filter((q) => q.unitPrice !== null)
  if (priced.length > 0) {
    known = true
    for (const q of priced) items.add(q.itemNumber)
  }
  const own = input.report?.ownSupplierName
  if (own) {
    const lines = input.report?.lines.filter((l) => l.supplierName === own) ?? []
    if (lines.length > 0) {
      known = true
      for (const l of lines) items.add(l.itemNumber)
    }
  }
  return known ? items : null
}

/** The items of the call the uploaded offers report knows of (anyone's offers). Pure. */
export function reportItemsOf(input: BidEvidenceInput): number[] {
  return [...new Set(input.report?.lines.map((l) => l.itemNumber) ?? [])]
}

/** The evidence of one opportunity of a company (its quote and its uploaded report). */
export async function loadBidEvidence(companyId: string, opportunityId: string): Promise<BidEvidenceInput> {
  const [quote, report] = await Promise.all([
    prisma.quoteLine.findMany({ where: { companyId, opportunityId }, select: { itemNumber: true, unitPrice: true } }),
    prisma.offerReport.findFirst({
      where: { companyId, opportunityId },
      select: { ownSupplierName: true, lines: { select: { itemNumber: true, supplierName: true } } },
    }),
  ])
  return {
    quote: quote.map((q) => ({ itemNumber: q.itemNumber, unitPrice: q.unitPrice === null ? null : Number(q.unitPrice) })),
    report,
  }
}
