import type { Opportunity } from '@prisma/client'
import { prisma } from '@/lib/db/prisma'
import { scopedWhere, type CompanyScope } from '@/lib/authz/guards'
import { arceTenderId } from '@/lib/opportunities/closing-evidence'
import { extractDocumentLinks } from '@/lib/tender-conditions/documents'
import { normalizeRut } from './acta'
import { itemResults, type AwardLineRow, type ItemResult } from './award'
import { bidItemsFrom, loadBidEvidence, reportItemsOf } from './bid-evidence'
import { competitorHistory, type CompetitorStats } from './view'

// MKT3a: a call's opening record and adjudication as one company sees them in
// the ficha. The call's rows are public and shared (global tables); the
// company's own data (its opportunities, quote) goes through its scope.

export interface FollowUpOfferer {
  rut: string
  name: string
  own: boolean
  history: CompetitorStats
}

export interface TenderFollowUpView {
  awardStatus: string | null
  offerers: FollowUpOfferer[]
  openedAt: Date | null
  actaUrl: string | null
  lines: AwardLineRow[]
  resolutionUrl: string | null
  results: ItemResult[]
  companyRut: string | null
  /** The items the company offered on, by the evidence (quote, uploaded report); null when no source says. */
  bidItems: number[] | null
}

export async function loadTenderFollowUp(
  scope: CompanyScope,
  opportunity: Pick<Opportunity, 'id' | 'externalId' | 'opportunityId'>,
  company: { rut: string | null; legalName: string | null },
  quote: readonly { itemNumber: number; unitPrice: number | null; currency: string }[]
): Promise<TenderFollowUpView> {
  const tenderId = arceTenderId(opportunity)
  const [tender, offerRows, lineRows] = await Promise.all([
    prisma.globalTender.findUnique({ where: { tenderId }, select: { awardStatus: true } }),
    prisma.tenderOfferer.findMany({
      where: { globalTenderId: tenderId },
      select: { rut: true, name: true, openedAt: true, documentName: true },
      orderBy: { name: 'asc' },
    }),
    prisma.tenderAwardLine.findMany({ where: { globalTenderId: tenderId }, orderBy: [{ itemNumber: 'asc' }, { supplierName: 'asc' }] }),
  ])
  const companyRut = normalizeRut(company.rut)
  const evidence = await loadBidEvidence(scope.companyId, opportunity.id)
  const bidItems = bidItemsFrom(evidence)

  // Competitors' history across the calls this company follows (any of its opportunities).
  let history = new Map<string, CompetitorStats>()
  if (offerRows.length > 0) {
    const followed = await prisma.opportunity.findMany({
      where: scopedWhere(scope, {}),
      select: { externalId: true, opportunityId: true },
    })
    const followedIds = new Set(followed.map(arceTenderId))
    const ruts = offerRows.map((o) => o.rut)
    const [otherOffers, otherAwards] = await Promise.all([
      prisma.tenderOfferer.findMany({
        where: { rut: { in: ruts }, globalTenderId: { in: [...followedIds] } },
        select: { globalTenderId: true, rut: true },
      }),
      prisma.tenderAwardLine.findMany({
        where: { globalTenderId: { in: [...followedIds] }, OR: [{ supplierRut: { in: ruts } }, { supplierRut: null }] },
        select: { globalTenderId: true, supplierRut: true, supplierName: true },
      }),
    ])
    history = competitorHistory(offerRows, followedIds, otherOffers, otherAwards)
  }

  // The opening record's link, from the call's cached page.
  let actaUrl: string | null = null
  const documentName = offerRows[0]?.documentName
  if (documentName) {
    const page = await prisma.globalTender.findUnique({ where: { tenderId }, select: { detailHtml: true } })
    actaUrl = extractDocumentLinks(page?.detailHtml).find((d) => d.name === documentName)?.url ?? null
  }

  const lines: AwardLineRow[] = lineRows.map((l) => ({
    itemNumber: l.itemNumber,
    articleCode: l.articleCode,
    supplierName: l.supplierName,
    supplierRut: l.supplierRut,
    unitPriceNoTax: l.unitPriceNoTax === null ? null : Number(l.unitPriceNoTax),
    currency: l.currency,
    quantity: l.quantity,
    variation: l.variation,
    resolution: l.resolution,
    awardedAt: l.awardedAt,
  }))

  return {
    awardStatus: tender?.awardStatus ?? null,
    offerers: offerRows.map((o) => ({
      rut: o.rut,
      name: o.name,
      own: companyRut !== null && o.rut === companyRut,
      history: history.get(o.rut) ?? { tenders: 0, won: 0 },
    })),
    openedAt: offerRows[0]?.openedAt ?? null,
    actaUrl,
    lines,
    resolutionUrl: lines.find((l) => l.resolution)?.resolution ?? null,
    results: tender?.awardStatus
      ? itemResults(lines, { rut: companyRut, legalName: company.legalName }, quote, bidItems, reportItemsOf(evidence))
      : [],
    companyRut,
    bidItems: bidItems ? [...bidItems].sort((a, b) => a - b) : null,
  }
}
