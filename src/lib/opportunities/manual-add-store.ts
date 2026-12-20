// OPP-MANUAL: the production side effects of a manual addition (Prisma, the
// shared ARCE cache and fetchers, the criba's classifier). Every query is
// scoped to the verified company the server action passes in.

import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/db/prisma'
import type { CompanyScope } from '@/lib/authz/guards'
import { montevideoStartOfTodayInstant } from '@/lib/dates'
import { fetchCallViewWithRetry, readDetailHtml, type DetailRead } from '@/lib/pipeline/global-ingestion'
import { ENRICH_TIMEOUT_MS, withRetry } from '@/lib/pipeline/item-enrichment'
import { classifyTenders } from '@/lib/pipeline/classifier'
import type { TenderItemsForMatch } from '@/lib/pipeline/keywordFilter'
import { adjudicationState, extractBuyObject, parseTenderDetail, type TenderItem } from '@/lib/scraper/arce-parser'
import { enrichOpportunity, resolveClosingDate } from '@/lib/scraper/enricher'
import { getOnboardingExamples } from '@/lib/actions/onboarding-opportunities'
import { enqueueConditionsForNewOpportunities } from '@/lib/tender-conditions/queue'
import { applyStoredTenderResults, storeTenderResultsNow } from '@/lib/award-followup/job'
import {
  MANUAL_RUN_KIND,
  MANUAL_SOURCE,
  arceDetailUrl,
  buildManualTender,
  isMissingTenderPage,
  manualClosedMessage,
  type ArceReadResult,
  type ManualAddDeps,
  type ManualOpportunityData,
} from './manual-add'

/** The detail page, fresh from the shared cache or ARCE; a stale copy counts as "ARCE did not answer". */
async function readFreshDetail(tenderId: string): Promise<DetailRead> {
  return withRetry(async () => {
    const read = await readDetailHtml(tenderId, arceDetailUrl(tenderId), new Date(), { timeoutMs: ENRICH_TIMEOUT_MS })
    if (read.html === null || read.source === 'none' || read.source === 'stale') {
      throw new Error(read.error ?? 'ARCE no respondió')
    }
    return read
  })
}

/** Items of the call for the classifier: the shared ones, else the call view (stored for everyone). Best effort. */
async function callItems(
  tenderId: string,
  row: { tenderItems: Prisma.JsonValue; articleCodes: string[]; detailFetchedAt: Date | null } | null
): Promise<TenderItemsForMatch | null> {
  let items = (row?.tenderItems as unknown as TenderItem[] | null) ?? null
  let articleCodes = row?.articleCodes ?? []
  if (items === null && !row?.detailFetchedAt) {
    try {
      const detail = await fetchCallViewWithRetry(tenderId)
      const data: Prisma.GlobalTenderUpdateInput = {
        tenderItems: detail.tenderItems as unknown as Prisma.InputJsonValue,
        articleCodes: detail.articleCodes,
        detailFetchedAt: new Date(),
      }
      if (detail.objectDescription !== null) data.objectDescription = detail.objectDescription
      await prisma.globalTender.update({ where: { tenderId }, data })
      items = detail.tenderItems
      articleCodes = detail.articleCodes
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      console.warn(`[CRIBAL][MANUAL] sin ítems para ${tenderId}: ${message}`)
    }
  }
  const itemNames = (items ?? []).map((item) => item.name).filter(Boolean)
  return itemNames.length > 0 || articleCodes.length > 0 ? { itemNames, articleCodes } : null
}

async function readTender(tenderId: string): Promise<ArceReadResult> {
  let detail: DetailRead
  try {
    detail = await readFreshDetail(tenderId)
  } catch (error) {
    return { kind: 'unavailable', error: error instanceof Error ? error.message : String(error) }
  }
  const html = detail.html ?? ''
  if (isMissingTenderPage(html)) {
    // Do not keep a shared row for an id ARCE does not know (only the page we just cached).
    await prisma.globalTender.deleteMany({ where: { tenderId, title: null, rssContent: null } })
    return { kind: 'not_found' }
  }

  const row = await prisma.globalTender.findUnique({
    where: { tenderId },
    select: {
      title: true,
      rssContent: true,
      publicationDate: true,
      objectDescription: true,
      tenderItems: true,
      articleCodes: true,
      detailFetchedAt: true,
    },
  })
  const parsed = parseTenderDetail(html)
  const tender = buildManualTender({
    tenderId,
    html,
    feed: row && (row.title || row.rssContent) ? row : null,
    objectDescription: row?.objectDescription ?? extractBuyObject(html),
    publicationDate: parsed.publicationDate,
  })
  const adjudication = adjudicationState(html)
  const closingDate = resolveClosingDate(parsed.closingDate, `${tender.title} ${tender.description}`, null)
  // A closed call gets no AI analysis: its items come with the enrichment after it is created.
  const open = manualClosedMessage(adjudication, closingDate, new Date()) === null
  const items = open ? await callItems(tenderId, row) : null
  return { kind: 'ok', read: { tender, adjudication, closingDate, items } }
}

/** The company's synthetic run that owns its manual additions (Opportunity.runId is required). */
async function manualRunId(companyId: string): Promise<string> {
  const existing = await prisma.run.findFirst({
    where: { companyId, kind: MANUAL_RUN_KIND },
    select: { id: true },
  })
  if (existing) return existing.id
  const now = new Date()
  const run = await prisma.run.create({
    data: { companyId, kind: MANUAL_RUN_KIND, status: 'COMPLETED', startedAt: now, finishedAt: now },
    select: { id: true },
  })
  return run.id
}

function opportunityFields(data: ManualOpportunityData) {
  const { tender, result } = data
  return {
    externalId: tender.tenderId,
    sourceType: tender.source,
    source: MANUAL_SOURCE,
    publicationDate: tender.publicationDate,
    organismo: tender.organismo || null,
    title: tender.title,
    description: tender.description || null,
    url: tender.url,
    tenderType: tender.tenderType,
    category: result.category || null,
    score: result.score,
    summary: result.summary,
    recommendedPlay: result.recommendedPlay,
    closingDate: data.closingDate,
    aiRawOutput: result as unknown as Prisma.InputJsonValue,
    status: data.status,
    detectedAt: new Date(),
  }
}

/** The production dependencies of addManualOpportunity for a verified company. */
export function manualAddDeps(scope: CompanyScope): ManualAddDeps {
  return {
    now: () => new Date(),

    findExisting: (companyId, opportunityId) =>
      prisma.opportunity.findUnique({
        where: { companyId_opportunityId: { companyId: scope.companyId, opportunityId } },
        select: { id: true, source: true },
      }),

    countManualToday: (_companyId, now) =>
      prisma.opportunity.count({
        where: { companyId: scope.companyId, source: MANUAL_SOURCE, detectedAt: { gte: montevideoStartOfTodayInstant(now) } },
      }),

    readTender,

    classify: async (_companyId, read) => {
      const company = await prisma.companyConfig.findUniqueOrThrow({ where: { id: scope.companyId } })
      const examples = await getOnboardingExamples(scope.companyId)
      const items = new Map<string, TenderItemsForMatch>()
      if (read.items) items.set(read.tender.tenderId, read.items)
      const outcome = await classifyTenders([read.tender], company, examples, items)
      return { result: outcome.results[0] ?? null, costUsd: outcome.costUsd }
    },

    save: async (_companyId, data, replaceId) => {
      const runId = await manualRunId(scope.companyId)
      const key = { companyId: scope.companyId, opportunityId: data.tender.opportunityId }
      if (replaceId) {
        // An onboarding calibration mark of the same call becomes the followed opportunity.
        const updated = await prisma.opportunity.update({
          where: { companyId_opportunityId: key },
          data: { ...opportunityFields(data), runId, dismissReason: null, dismissComment: null, dismissedAt: null },
          select: { id: true },
        })
        return { id: updated.id, created: true }
      }
      try {
        const created = await prisma.opportunity.create({
          data: { ...opportunityFields(data), companyId: scope.companyId, runId, opportunityId: data.tender.opportunityId },
          select: { id: true },
        })
        return { id: created.id, created: true }
      } catch (error) {
        // Another request (or the criba) created it meanwhile.
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
          const existing = await prisma.opportunity.findUniqueOrThrow({
            where: { companyId_opportunityId: key },
            select: { id: true },
          })
          return { id: existing.id, created: false }
        }
        throw error
      }
    },

    afterCreate: async (_companyId, id, tender, closed) => {
      try {
        await enrichOpportunity(scope, id)
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        console.warn(`[CRIBAL][MANUAL] no se pudo enriquecer ${id}: ${message}`)
      }
      // OPP-MANUAL2: a closed call gets the ficha, items and results, not the pliego's AI conditions.
      if (!closed) await enqueueConditionsForNewOpportunities([{ externalId: tender.tenderId, opportunityId: tender.opportunityId }])
    },

    storeResults: (tenderId) => storeTenderResultsNow(tenderId),

    applyResults: (tenderId) => applyStoredTenderResults(tenderId),

    log: (line) => console.log(line),
  }
}
