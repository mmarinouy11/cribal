import { prisma } from '@/lib/db/prisma'
import { runUnscoped } from '@/lib/db/unscoped'
import { arceTenderId } from '@/lib/opportunities/closing-evidence'
import { normalize } from '@/lib/pipeline/normalizer'
import type { RssItem } from '@/lib/pipeline/fetcher'
import { delay, getOrFetchDetailHtml, INTER_REQUEST_DELAY_MS } from '@/lib/pipeline/global-ingestion'
import { adjudicationState } from '@/lib/scraper/arce-parser'
import { applyAward, saveAwardLines } from './results'
import { applyOfferers, findOpeningRecord, opportunitiesOnTender, saveOfferers } from './offerers'
import {
  awardStatusOf,
  dueFollowUps,
  FOLLOW_UP_STATUSES,
  followUpLogLine,
  followUpUntilFor,
  type DueTender,
  type FollowUpTenderState,
} from './selection'

// MKT3a: the daily follow-up of calls after their closing (public ARCE data
// only). Each due call's detail page is read through the shared daily HTML
// cache, paced like the rest of the ARCE traffic; a call the RSS republished
// since our last look is re-read fresh. System code across every company.

const ARCE_DETAIL_BASE = 'https://www.comprasestatales.gub.uy/consultas/detalle/id'
// Feeds refreshed within this window count as "today's" RSS.
const RSS_WINDOW_MS = 26 * 60 * 60 * 1000

export interface FollowUpCounts {
  checked: number
  newActas: number
  newAwards: number
}

let running = false

/** Latest publication instant of each call in the feeds fetched within the window (real instants). */
export function rssPublications(feeds: readonly { items: readonly RssItem[] }[]): Map<string, Date> {
  const out = new Map<string, Date>()
  for (const feed of feeds) {
    for (const item of feed.items) {
      const tender = normalize(item)
      if (!tender.tenderId || !tender.publicationDate) continue
      const prev = out.get(tender.tenderId)
      if (!prev || tender.publicationDate.getTime() > prev.getTime()) out.set(tender.tenderId, tender.publicationDate)
    }
  }
  return out
}

async function loadRssPublications(now: Date): Promise<Map<string, Date>> {
  const rows = await prisma.feedCache.findMany({
    where: { lastFetchedAt: { gte: new Date(now.getTime() - RSS_WINDOW_MS) } },
    select: { itemsJson: true },
  })
  return rssPublications(
    rows.map((r) => ({ items: Array.isArray(r.itemsJson) ? (r.itemsJson as unknown as RssItem[]) : [] }))
  )
}

/** Check one due call: read its page and store what ARCE shows. Returns whether its award is new. */
async function checkTender(due: DueTender, previous: FollowUpTenderState | undefined, rssAt: Date | null, now: Date) {
  const html = await getOrFetchDetailHtml(due.tenderId, `${ARCE_DETAIL_BASE}/${due.tenderId}`, now, {
    freshAfter: due.reason === 'rss' ? rssAt : null,
  })
  if (html === null) {
    console.warn(`[CRIBAL][SEGUIMIENTO] ${due.tenderId}: no se pudo leer la página del llamado`)
    return { checked: false, newActa: false, newAward: false }
  }

  // Opening record: looked for until found (then read from the shared table),
  // and applied to every company's opportunity on each check — a company that
  // loads its RUT later is confirmed on the next one.
  let newActa = false
  const knownOfferers = await prisma.tenderOfferer.count({ where: { globalTenderId: due.tenderId } })
  if (knownOfferers === 0) {
    const found = await findOpeningRecord(html)
    if (found) newActa = (await saveOfferers(due.tenderId, found.record, found.documentName)) > 0
  }
  const opportunities = await opportunitiesOnTender(due.tenderId)
  await applyOfferers(due.tenderId, opportunities)

  // Adjudication: who won each item (shared), then each bidding company's outcome.
  const awardStatus = awardStatusOf(adjudicationState(html))
  if (awardStatus) {
    const lines = await saveAwardLines(due.tenderId, html)
    await applyAward(due.tenderId, awardStatus, lines, opportunities)
  }
  await prisma.globalTender.update({
    where: { tenderId: due.tenderId },
    data: {
      awardCheckedAt: now,
      followUpUntil: followUpUntilFor(due.closing),
      ...(awardStatus ? { awardStatus } : {}),
    },
  })
  return { checked: true, newActa, newAward: awardStatus !== null && !previous?.awardStatus }
}

async function followUp(now: Date): Promise<FollowUpCounts> {
  const opportunities = await prisma.opportunity.findMany({
    where: {
      OR: [
        { status: { in: FOLLOW_UP_STATUSES } },
        { quoteLines: { some: {} } },
        { requirementChecks: { some: {} } },
      ],
    },
    select: {
      externalId: true,
      opportunityId: true,
      status: true,
      closingDate: true,
      _count: { select: { quoteLines: true, requirementChecks: true } },
    },
  })
  const candidates = opportunities.map((o) => ({
    tenderId: arceTenderId(o),
    status: o.status,
    closingDate: o.closingDate,
    quoteLines: o._count.quoteLines,
    requirementChecks: o._count.requirementChecks,
  }))
  const ids = [...new Set(candidates.map((c) => c.tenderId))]
  const tenderRows = await prisma.globalTender.findMany({
    where: { tenderId: { in: ids } },
    select: { tenderId: true, awardStatus: true, awardCheckedAt: true },
  })
  const tenders = new Map(tenderRows.map((t) => [t.tenderId, t]))
  const rss = await loadRssPublications(now)
  const due = dueFollowUps(candidates, tenders, rss, now)

  const counts: FollowUpCounts = { checked: 0, newActas: 0, newAwards: 0 }
  for (let i = 0; i < due.length; i++) {
    try {
      const result = await checkTender(due[i], tenders.get(due[i].tenderId), rss.get(due[i].tenderId) ?? null, now)
      if (result.checked) counts.checked++
      if (result.newActa) counts.newActas++
      if (result.newAward) counts.newAwards++
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      console.error(`[CRIBAL][SEGUIMIENTO] ${due[i].tenderId}: ${message}`)
    }
    if (i < due.length - 1) await delay(INTER_REQUEST_DELAY_MS)
  }
  return counts
}

/** The daily follow-up job (cron + `npm run award:followup`). Never throws. */
export async function runAwardFollowUp(now: Date = new Date()): Promise<FollowUpCounts | null> {
  if (running) {
    console.log('[CRIBAL][SEGUIMIENTO] Ya hay un seguimiento en curso — se omite')
    return null
  }
  running = true
  try {
    const counts = await runUnscoped('award follow-up: public results of calls companies worked (system code)', () =>
      followUp(now)
    )
    console.log(followUpLogLine(counts))
    return counts
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    console.error(`[CRIBAL][SEGUIMIENTO] Error en el seguimiento: ${message}`)
    return null
  } finally {
    running = false
  }
}
