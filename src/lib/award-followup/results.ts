import { OpportunityStatus } from '@prisma/client'
import { prisma } from '@/lib/db/prisma'
import { parseAdjudicationDetail } from '@/lib/scraper/arce-parser'
import { extractDocumentLinks } from '@/lib/tender-conditions/documents'
import { automaticOutcome, awardLineRows, companyBid, itemResults, type AwardLineRow } from './award'
import { normalizeRut } from './acta'
import { followUpTag, type ApplyOptions, type TenderOpportunity } from './offerers'
import { isFinalAwardStatus, type AwardStatus } from './selection'
import { bidItemsFrom, loadBidEvidence } from './bid-evidence'
import { arceTenderId } from '@/lib/opportunities/closing-evidence'

// MKT3a: store a call's adjudication (shared, public) and set each bidding
// company's outcome. System code: the follow-up job runs it inside
// runUnscoped, and every company row is addressed with its companyId.

/** The resolution document of an adjudication page, when published. */
export function resolutionUrlOf(html: string): string | null {
  return extractDocumentLinks(html).find((d) => /resol/i.test(d.name))?.url ?? null
}

/** The award lines an adjudication page shows. */
export function awardRowsOf(html: string): AwardLineRow[] {
  return awardLineRows(parseAdjudicationDetail(html), resolutionUrlOf(html))
}

/** Replace the call's award lines with what the page shows now. */
export async function saveAwardLines(tenderId: string, html: string): Promise<AwardLineRow[]> {
  const rows = awardRowsOf(html)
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
  opportunities: readonly TenderOpportunity[],
  options: ApplyOptions = {}
): Promise<number> {
  const offerers =
    options.offerers ?? (await prisma.tenderOfferer.findMany({ where: { globalTenderId: tenderId }, select: { rut: true } }))
  const tag = followUpTag(options.dryRun)
  let set = 0
  for (const opp of opportunities) {
    const quote = await prisma.quoteLine.findMany({
      where: { companyId: opp.companyId, opportunityId: opp.id },
      select: { itemNumber: true, unitPrice: true, currency: true },
    })
    const results = itemResults(
      lines,
      { rut: opp.companyRut, legalName: opp.companyLegalName },
      quote.map((q) => ({ itemNumber: q.itemNumber, unitPrice: q.unitPrice === null ? null : Number(q.unitPrice), currency: q.currency })),
      bidItemsFrom(await loadBidEvidence(opp.companyId, opp.id))
    )
    const outcome = automaticOutcome({
      awardStatus,
      results,
      bid: companyBid(opp.status, opp.companyRut, offerers),
      status: opp.status,
      outcomeSource: opp.outcomeSource,
    })
    if (options.dryRun) {
      const items = results.map((r) => `${r.itemNumber}:${r.result}`).join(' ') || 'sin ítems'
      console.log(`${tag} ${tenderId}: oportunidad ${opp.id} (empresa ${opp.companyId}) → ${outcome ?? 'sin resultado automático'} [${items}]`)
    }
    if (!outcome) continue
    if (opp.status === OpportunityStatus.CERRADA && opp.outcome === outcome && opp.outcomeSource === 'AUTO') continue
    if (!options.dryRun) {
      await prisma.opportunity.update({
        where: { id: opp.id, companyId: opp.companyId },
        data: { status: OpportunityStatus.CERRADA, outcome, outcomeSource: 'AUTO', statusSource: null },
      })
    }
    set++
  }
  if (set > 0) console.log(`${tag} ${tenderId}: resultado automático en ${set} oportunidad(es)`)
  return set
}

/**
 * Recompute one opportunity's automatic outcome from the stored adjudication
 * and its current evidence (after an offers report is uploaded, its supplier
 * chosen, or the report removed). An outcome set by hand is never touched; an
 * automatic one the evidence no longer supports is cleared (the call stays
 * CERRADA). Never throws.
 */
export async function recomputeOutcome(companyId: string, opportunityId: string): Promise<void> {
  try {
    const opp = await opportunitiesOnTenderOf(companyId, opportunityId)
    if (!opp || opp.outcomeSource === 'MANUAL') return
    const tender = await prisma.globalTender.findUnique({ where: { tenderId: opp.tenderId }, select: { awardStatus: true } })
    if (!isFinalAwardStatus(tender?.awardStatus ?? null)) return
    const awardStatus = tender?.awardStatus as AwardStatus
    const [lineRows, offerers, quote] = await Promise.all([
      prisma.tenderAwardLine.findMany({ where: { globalTenderId: opp.tenderId } }),
      prisma.tenderOfferer.findMany({ where: { globalTenderId: opp.tenderId }, select: { rut: true } }),
      prisma.quoteLine.findMany({ where: { companyId, opportunityId }, select: { itemNumber: true, unitPrice: true, currency: true } }),
    ])
    const lines: AwardLineRow[] = lineRows.map((l) => ({ ...l, unitPriceNoTax: l.unitPriceNoTax === null ? null : Number(l.unitPriceNoTax) }))
    const results = itemResults(
      lines,
      { rut: opp.companyRut, legalName: opp.companyLegalName },
      quote.map((q) => ({ itemNumber: q.itemNumber, unitPrice: q.unitPrice === null ? null : Number(q.unitPrice), currency: q.currency })),
      bidItemsFrom(await loadBidEvidence(companyId, opportunityId))
    )
    // An automatic outcome already set means the follow-up saw the company bid.
    const bid = companyBid(opp.status, opp.companyRut, offerers) || opp.outcomeSource === 'AUTO'
    const outcome = automaticOutcome({ awardStatus, results, bid, status: opp.status, outcomeSource: opp.outcomeSource })
    if (outcome && (outcome !== opp.outcome || opp.status !== OpportunityStatus.CERRADA || opp.outcomeSource !== 'AUTO')) {
      await prisma.opportunity.update({
        where: { id: opportunityId, companyId },
        data: { status: OpportunityStatus.CERRADA, outcome, outcomeSource: 'AUTO', statusSource: null },
      })
    } else if (!outcome && opp.outcomeSource === 'AUTO' && opp.outcome) {
      await prisma.opportunity.update({ where: { id: opportunityId, companyId }, data: { outcome: null, outcomeSource: null } })
      console.log(`[CRIBAL][SEGUIMIENTO] ${opp.tenderId}: resultado automático de ${opportunityId} quitado (la evidencia ya no lo sostiene)`)
    }
  } catch (error) {
    console.error(`[CRIBAL][SEGUIMIENTO] recalcular ${opportunityId}: ${error instanceof Error ? error.message : String(error)}`)
  }
}

/** One company's opportunity, with its call id and the company's RUT / razón social (scoped to that company). */
async function opportunitiesOnTenderOf(companyId: string, opportunityId: string) {
  const row = await prisma.opportunity.findFirst({
    where: { id: opportunityId, companyId },
    select: {
      externalId: true,
      opportunityId: true,
      status: true,
      outcome: true,
      outcomeSource: true,
      company: { select: { profile: { select: { rut: true, legalName: true } } } },
    },
  })
  if (!row) return null
  return {
    tenderId: arceTenderId(row),
    status: row.status,
    outcome: row.outcome,
    outcomeSource: row.outcomeSource,
    companyRut: normalizeRut(row.company.profile?.rut),
    companyLegalName: row.company.profile?.legalName ?? null,
  }
}
