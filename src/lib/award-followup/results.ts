import { OpportunityStatus } from '@prisma/client'
import { prisma } from '@/lib/db/prisma'
import { parseAdjudicationDetail } from '@/lib/scraper/arce-parser'
import { extractDocumentLinks } from '@/lib/tender-conditions/documents'
import { automaticOutcome, awardLineRows, companyBid, itemResults, type AwardLineRow } from './award'
import type { TenderOpportunity } from './offerers'
import type { AwardStatus } from './selection'

// MKT3a: store a call's adjudication (shared, public) and set each bidding
// company's outcome. System code: the follow-up job runs it inside
// runUnscoped, and every company row is addressed with its companyId.

/** The resolution document of an adjudication page, when published. */
export function resolutionUrlOf(html: string): string | null {
  return extractDocumentLinks(html).find((d) => /resol/i.test(d.name))?.url ?? null
}

/** Replace the call's award lines with what the page shows now. */
export async function saveAwardLines(tenderId: string, html: string): Promise<AwardLineRow[]> {
  const rows = awardLineRows(parseAdjudicationDetail(html), resolutionUrlOf(html))
  await prisma.$transaction([
    prisma.tenderAwardLine.deleteMany({ where: { globalTenderId: tenderId } }),
    prisma.tenderAwardLine.createMany({ data: rows.map((r) => ({ ...r, globalTenderId: tenderId })) }),
  ])
  return rows
}

/** Apply the adjudication to every company that bid. Returns how many outcomes were set. */
export async function applyAward(
  tenderId: string,
  awardStatus: AwardStatus,
  lines: readonly AwardLineRow[],
  opportunities: readonly TenderOpportunity[]
): Promise<number> {
  const offerers = await prisma.tenderOfferer.findMany({ where: { globalTenderId: tenderId }, select: { rut: true } })
  let set = 0
  for (const opp of opportunities) {
    const quote = await prisma.quoteLine.findMany({
      where: { companyId: opp.companyId, opportunityId: opp.id },
      select: { itemNumber: true, unitPrice: true, currency: true },
    })
    const results = itemResults(
      lines,
      { rut: opp.companyRut, legalName: opp.companyLegalName },
      quote.map((q) => ({ itemNumber: q.itemNumber, unitPrice: q.unitPrice === null ? null : Number(q.unitPrice), currency: q.currency }))
    )
    const outcome = automaticOutcome({
      awardStatus,
      results,
      bid: companyBid(opp.status, opp.companyRut, offerers),
      status: opp.status,
      outcomeSource: opp.outcomeSource,
    })
    if (!outcome) continue
    if (opp.status === OpportunityStatus.CERRADA && opp.outcome === outcome && opp.outcomeSource === 'AUTO') continue
    await prisma.opportunity.update({
      where: { id: opp.id, companyId: opp.companyId },
      data: { status: OpportunityStatus.CERRADA, outcome, outcomeSource: 'AUTO', statusSource: null },
    })
    set++
  }
  if (set > 0) console.log(`[CRIBAL][SEGUIMIENTO] ${tenderId}: resultado automático en ${set} oportunidad(es)`)
  return set
}
