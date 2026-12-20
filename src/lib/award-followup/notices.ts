import { OpportunityStatus, type Opportunity } from '@prisma/client'
import { prisma } from '@/lib/db/prisma'
import { montevideoStartOfTodayInstant } from '@/lib/dates'
import { arceTenderId } from '@/lib/opportunities/closing-evidence'
import { opportunityCallName, opportunityPedido, opportunityShortRef, type PedidoFields } from '@/lib/opportunities/opportunity-labels'
import { plural } from '@/lib/text/plural'
import { isOfferer, normalizeRut, openingLabel } from './acta'
import { companyBid, itemResults, type AwardLineRow } from './award'
import { bidItemsFrom, loadBidEvidence } from './bid-evidence'
import { awardStatusLabel, isVoidAward, offerResultHeadline } from './view'
import { withFallbackBuyers } from '@/lib/opportunities/buyer'
import { loadPedidoItemNames } from '@/lib/opportunities/pedido-items'

// MKT3a: the e-mail side of the follow-up — the digest's "Resultados" (opening
// records and adjudications new since the company's last digest) and the
// morning notice "Tu empresa no figura entre los oferentes del acta". Every
// query names the company explicitly (system jobs, no request scope).

const DAY_MS = 24 * 60 * 60 * 1000
// Without a previous digest, results of the last week count as new.
const FIRST_DIGEST_WINDOW_MS = 7 * DAY_MS
// An opening record older than this no longer triggers the morning notice.
const ACTA_NOTICE_WINDOW_MS = 7 * DAY_MS

/** One line of the digest's "Resultados". */
export interface DigestResult {
  opportunityId: string
  /** "<Tipo> <número> · <título> · <estado>". */
  text: string
  /** Second, grey line (null when no organismo is known). */
  organismo: string | null
}

/** MAIL1.4: "PFI - Comparación de precios 32026/2026 · <título>" — the reference a result line starts with. Pure. */
export function resultRef(opp: PedidoFields & { tenderType: string | null }, itemNames?: string[]): string {
  return [opportunityCallName(opp), opportunityPedido(opp, itemNames).text].filter(Boolean).join(' · ')
}

/** "CD 7044/2026 · Se presentaron 4 oferentes". */
export function actaResultText(ref: string, offerers: number): string {
  return `${ref} · ${offerers === 1 ? 'Se presentó 1 oferente' : `Se presentaron ${offerers} oferentes`}`
}

/**
 * "CD 7044/2026 · Adjudicada: ganaste 1 de 3 ítems" / "… · Adjudicada: no
 * resultaste adjudicado" / "… · Desierta". A company that did not bid gets the
 * plain status.
 */
export function awardResultText(ref: string, awardStatus: string, bid: boolean, headline: string | null): string {
  const label = awardStatusLabel(awardStatus) ?? awardStatus
  if (isVoidAward(awardStatus) || !bid || !headline) return `${ref} · ${label}`
  return `${ref} · Adjudicada: ${headline.charAt(0).toLowerCase()}${headline.slice(1)}`
}

/** The opportunities whose call results a company cares about: worked, bid, closed, or quoted. */
function resultsWhere(companyId: string) {
  return {
    companyId,
    OR: [
      { status: { in: [OpportunityStatus.PROCESANDO, OpportunityStatus.PENDIENTE_RESPUESTA, OpportunityStatus.OFERTADA, OpportunityStatus.CERRADA] } },
      { quoteLines: { some: {} } },
      { requirementChecks: { some: {} } },
      // OPP-MANUAL: a call the user added by hand is worked, even NUEVA.
      { source: 'manual', status: { not: OpportunityStatus.DESESTIMADA } },
    ],
  }
}

/** When the company's last digest went out (or a week ago without one). */
export async function lastDigestAt(companyId: string, now: Date): Promise<Date> {
  const last = await prisma.emailSend.findFirst({
    where: { kind: `DIGEST:${companyId}` },
    orderBy: { createdAt: 'desc' },
    select: { createdAt: true },
  })
  return last?.createdAt ?? new Date(now.getTime() - FIRST_DIGEST_WINDOW_MS)
}

/** The digest's "Resultados": opening records and adjudications found since `since`. */
/** OPP-MANUAL2: a result is news only when found after the company started following the call. Pure. */
export function isResultNews(foundAt: Date, followedSince: Date): boolean {
  return foundAt.getTime() > followedSince.getTime()
}

export async function loadDigestResults(companyId: string, since: Date): Promise<DigestResult[]> {
  const stored: Opportunity[] = await prisma.opportunity.findMany({ where: resultsWhere(companyId) })
  if (stored.length === 0) return []
  // A missing organismo is taken from global_tenders / the raw feed (display only).
  const opportunities = await withFallbackBuyers(stored)
  const byTender = new Map(opportunities.map((o) => [arceTenderId(o), o]))
  const ids = [...byTender.keys()]
  const [profile, newOffers, awarded] = await Promise.all([
    prisma.companyProfile.findUnique({ where: { companyId }, select: { rut: true, legalName: true } }),
    prisma.tenderOfferer.findMany({
      where: { globalTenderId: { in: ids }, createdAt: { gt: since } },
      select: { globalTenderId: true, createdAt: true },
    }),
    prisma.globalTender.findMany({
      where: { tenderId: { in: ids }, awardStatus: { not: null }, awardCheckedAt: { gt: since } },
      select: { tenderId: true, awardStatus: true, awardCheckedAt: true },
    }),
  ])
  const companyRut = normalizeRut(profile?.rut)
  const results: DigestResult[] = []
  const itemNames = await loadPedidoItemNames(opportunities)
  const refOf = (opp: Opportunity) => resultRef(opp, itemNames.get(opp.id))

  // OPP-MANUAL2: a result found before the company followed the call (a
  // closed call added by hand, its results stored first) is not news.
  const news = (opp: Opportunity, foundAt: Date | null) => !foundAt || isResultNews(foundAt, opp.detectedAt)
  const actaTenders = [
    ...new Set(
      newOffers
        .filter((o) => {
          const opp = byTender.get(o.globalTenderId)
          return !opp || news(opp, o.createdAt)
        })
        .map((o) => o.globalTenderId)
    ),
  ]
  for (const tenderId of actaTenders) {
    const opp = byTender.get(tenderId)
    if (!opp) continue
    const count = await prisma.tenderOfferer.count({ where: { globalTenderId: tenderId } })
    results.push({ opportunityId: opp.id, text: actaResultText(refOf(opp), count), organismo: opp.organismo?.trim() || null })
  }

  for (const tender of awarded) {
    const opp = byTender.get(tender.tenderId)
    if (!opp || !tender.awardStatus || !news(opp, tender.awardCheckedAt)) continue
    const [lineRows, offerers, quote] = await Promise.all([
      prisma.tenderAwardLine.findMany({ where: { globalTenderId: tender.tenderId } }),
      prisma.tenderOfferer.findMany({ where: { globalTenderId: tender.tenderId }, select: { rut: true } }),
      prisma.quoteLine.findMany({ where: { companyId, opportunityId: opp.id }, select: { itemNumber: true, unitPrice: true, currency: true } }),
    ])
    const lines: AwardLineRow[] = lineRows.map((l) => ({
      ...l,
      unitPriceNoTax: l.unitPriceNoTax === null ? null : Number(l.unitPriceNoTax),
    }))
    const quoteRows = quote.map((q) => ({ itemNumber: q.itemNumber, unitPrice: q.unitPrice === null ? null : Number(q.unitPrice), currency: q.currency }))
    const bidItems = bidItemsFrom(await loadBidEvidence(companyId, opp.id))
    const bid = companyBid(opp.status, companyRut, offerers) || (opp.status === OpportunityStatus.CERRADA && opp.outcomeSource === 'AUTO')
    const headline = offerResultHeadline({
      awardStatus: tender.awardStatus,
      results: itemResults(lines, { rut: companyRut, legalName: profile?.legalName ?? null }, quoteRows, bidItems),
      bidItems: bidItems ? [...bidItems] : null,
      offerersCount: offerers.length,
      openedAt: null,
    }).text
    results.push({
      opportunityId: opp.id,
      text: awardResultText(refOf(opp), tender.awardStatus, bid, headline),
      organismo: opp.organismo?.trim() || null,
    })
  }
  return results
}

/** A morning notice: the company bid but is not in the opening record. */
export interface ActaNotice {
  opportunityId: string
  ref: string
  text: string
}

/** "Tu empresa no figura entre los oferentes del acta de apertura (09/12 12:00). Verificá…". */
export function actaMissingText(openedAt: Date | null): string {
  const when = openedAt ? ` (${openingLabel(openedAt)})` : ''
  return `Tu empresa no figura entre los oferentes del acta de apertura${when}. Verificá que la oferta se haya cargado en el portal.`
}

/**
 * The company's OFERTADA opportunities whose opening record (found before
 * today, within the last week) does not list its RUT. Not sent yet is checked
 * by the caller (once per recipient and opportunity).
 */
export async function loadActaNotices(companyId: string, now: Date): Promise<ActaNotice[]> {
  const profile = await prisma.companyProfile.findUnique({ where: { companyId }, select: { rut: true } })
  const companyRut = normalizeRut(profile?.rut)
  if (!companyRut) return []
  const bids = await prisma.opportunity.findMany({ where: { companyId, status: OpportunityStatus.OFERTADA } })
  if (bids.length === 0) return []
  const byTender = new Map(bids.map((o) => [arceTenderId(o), o]))
  const startOfToday = montevideoStartOfTodayInstant(now)
  const offerers = await prisma.tenderOfferer.findMany({
    where: { globalTenderId: { in: [...byTender.keys()] } },
    select: { globalTenderId: true, rut: true, openedAt: true, createdAt: true },
  })
  const notices: ActaNotice[] = []
  for (const [tenderId, opp] of byTender) {
    const rows = offerers.filter((o) => o.globalTenderId === tenderId)
    if (rows.length === 0 || isOfferer(companyRut, rows)) continue
    const foundAt = Math.min(...rows.map((r) => r.createdAt.getTime()))
    if (foundAt >= startOfToday.getTime() || foundAt < now.getTime() - ACTA_NOTICE_WINDOW_MS) continue
    notices.push({ opportunityId: opp.id, ref: opportunityShortRef(opp), text: actaMissingText(rows[0].openedAt) })
  }
  return notices
}

/** The send-log key that makes the morning notice go out once per recipient and opportunity. */
export function actaNoticeKey(recipient: string, opportunityId: string) {
  // email_sends' unique key is (recipient, kind, day); a fixed "day" makes it once ever.
  return { recipient, kind: `ACTA_MISSING:${opportunityId}`, day: 'ONCE' }
}

/** "1 resultado" / "3 resultados" (digest subject part). */
export function resultsSubjectPart(n: number): string {
  return plural(n, 'resultado', 'resultados')
}
