import Parser from 'rss-parser'
import Anthropic from '@anthropic-ai/sdk'
import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/db/prisma'
import { scopedWhere, type CompanyScope } from '@/lib/authz/guards'
import { fetchArceHtml, delay } from './fetch-arce'
import { adjudicationState, parseAdjudicationDetail, type TenderItem } from './arce-parser'
import { getOrFetchDetailHtml } from '@/lib/pipeline/global-ingestion'
import { arceTenderId } from '@/lib/opportunities/closing-evidence'
import { loadOpportunityItems } from '@/lib/opportunities/load-items'
import {
  groupAwardLines,
  referenceStats,
  type MarketLine,
} from '@/lib/market/award-matching'
import { buildMarketSummaryPrompt, SUMMARY_SYSTEM, type SummaryPromptInput } from '@/lib/market/summary-prompt'
import { conditionsForPrompt } from '@/lib/tender-conditions/load'
import {
  availableAwards,
  awardBudget,
  budgetCeiling,
  codeCoverage,
  codesDone,
  pickLeads,
  PER_CODE,
  type AwardLead,
  type CodeFeed,
} from '@/lib/market/lead-quota'
import { articleJobState, jobState, MARKET_DOC_VERSION, readMarketDoc, refineItemMarket, runningDoc, type ItemMarket, type MarketDocV2 } from '@/lib/market/analysis-doc'

// The award quota lives in lib/market/lead-quota.ts (pure, tested).
export { pickLeads, type AwardLead } from '@/lib/market/lead-quota'

// Market analysis per tender item (MKT1). For each article code of the
// opportunity it reads the ARCE award (ADJ) feed, fetches the award pages
// through the shared global_tenders HTML cache (public data, reused by every
// company), parses every awarded line and groups them per tender item
// (lib/market/award-matching.ts). It runs as a background job: the server
// action starts it and returns; progress lives in the MarketAnalysis JSON
// document (lib/market/analysis-doc.ts).

const RSS_BASE = 'https://www.comprasestatales.gub.uy/consultas/rss/tipo-pub/ADJ'
const DETAIL_BASE = 'https://www.comprasestatales.gub.uy/consultas/detalle/id'
const MODEL = 'claude-sonnet-4-6'
const ARCE_PACE_MS = 300

// --- v1 shapes (before MKT1), still rendered for old analyses ----------------

export interface AdjudicationRecord {
  tenderId: string
  organismo: string
  objeto: string
  adjudicatedTo: string
  unitPrice: number | null // unit price of the item matching the opportunity
  unit: string | null // its unit of measure (UNIDAD, HORA, MENSUAL…)
  amount: number | null // total contract amount
  currency: string
  date: string | null
  url: string
}

export interface CompetitorProfile {
  name: string
  rut: string
  timesParticipated: number
  timesWon: number
  winRate: number
  totalAmountWon: number
  organisms: string[]
  lastSeen: string | null
}

/**
 * A price sample for a single unit of measure and currency (v1 analyses).
 */
export interface PriceBucket {
  unit: string
  currency: string
  sampleSize: number
  unitPrices: number[]
  min: number
  max: number
  average: number
  median: number
  suggestedRange: { low: number; high: number }
}

export interface PriceIntelligence {
  buckets: PriceBucket[]
  lastUpdated: string
}

interface ParsedAdjudication {
  record: AdjudicationRecord
  detail: ReturnType<typeof parseAdjudicationDetail>
}

function organismoFromTitle(title: string): string {
  const parts = title.split('|')
  return parts.length > 1 ? parts[parts.length - 1].trim() : ''
}

export function buildCompetitorMap(
  adjudications: ParsedAdjudication[],
  articleCodes: string[]
): CompetitorProfile[] {
  const codeSet = new Set(articleCodes)
  const map = new Map<string, CompetitorProfile>()

  for (const adj of adjudications) {
    // Only consider adjudicated items whose article code matches the
    // opportunity, so competitors reflect this exact good/service rather than
    // unrelated items bundled into the same adjudication.
    const matchingItems = adj.detail.adjudicatedItems.filter(
      (item) => codeSet.size === 0 || (item.articleCode && codeSet.has(item.articleCode))
    )
    // Skip adjudications that don't actually involve our article code: their
    // participants are not competitors for this good/service.
    if (matchingItems.length === 0 && codeSet.size > 0) continue

    const winners = new Set<string>()
    for (const item of matchingItems) {
      const key = item.providerRut || item.providerName
      if (!key) continue
      winners.add(key)

      const existing =
        map.get(key) ??
        ({
          name: item.providerName,
          rut: item.providerRut ?? '',
          timesParticipated: 0,
          timesWon: 0,
          winRate: 0,
          totalAmountWon: 0,
          organisms: [],
          lastSeen: null,
        } satisfies CompetitorProfile)

      existing.totalAmountWon += item.totalWithTax ?? item.unitPriceNoTax ?? 0
      if (adj.record.organismo && !existing.organisms.includes(adj.record.organismo)) {
        existing.organisms.push(adj.record.organismo)
      }
      if (adj.record.date && (!existing.lastSeen || adj.record.date > existing.lastSeen)) {
        existing.lastSeen = adj.record.date
      }
      map.set(key, existing)
    }

    // Count a win once per adjudication per winner.
    for (const key of winners) {
      const profile = map.get(key)
      if (profile) {
        profile.timesWon += 1
        profile.timesParticipated += 1
      }
    }

    // Participants who did not win still count as participations.
    for (const participant of adj.detail.participants) {
      const key = participant.documentNumber || participant.name
      if (!key || winners.has(key)) continue
      const existing =
        map.get(key) ??
        ({
          name: participant.name,
          rut: participant.documentNumber,
          timesParticipated: 0,
          timesWon: 0,
          winRate: 0,
          totalAmountWon: 0,
          organisms: [],
          lastSeen: adj.record.date,
        } satisfies CompetitorProfile)
      existing.timesParticipated += 1
      map.set(key, existing)
    }
  }

  const profiles = [...map.values()]
  for (const profile of profiles) {
    profile.winRate =
      profile.timesParticipated > 0
        ? Math.round((profile.timesWon / profile.timesParticipated) * 100) / 100
        : 0
  }
  return profiles.sort((a, b) => b.totalAmountWon - a.totalAmountWon)
}


// --- Leads --------------------------------------------------------------------

/** ARCE's award feed filtered by article code (newest first). */
function articleFeedUrl(code: string): string {
  return `${RSS_BASE}/tipo-doc/C/tipo-fecha/PUB/filtro-cat/CAT/cod-articulo/${encodeURIComponent(code)}/tipo-orden/DESC`
}

/** The award feed of an article code; null when ARCE could not be read (not the same as an empty feed). */
async function readArticleFeed(code: string): Promise<AwardLead[] | null> {
  const xml = await fetchArceHtml(articleFeedUrl(code))
  if (!xml) return null
  try {
    const feed = await new Parser().parseString(xml)
    return (feed.items ?? []).flatMap((item) => {
      const id = item.link?.match(/\/id\/(\d+)/)?.[1]
      return id ? [{ tenderId: id, url: `${DETAIL_BASE}/${id}`, feedTitle: item.title ?? '' }] : []
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    console.warn(`[CRIBAL][MERCADO] Error leyendo el feed del artículo ${code}: ${message}`)
    return null
  }
}

/** Award lines of one page, with the award's own facts. */
function marketLines(tenderId: string, detail: ReturnType<typeof parseAdjudicationDetail>, feedTitle: string): MarketLine[] {
  const date = detail.purchaseDate ? detail.purchaseDate.toISOString() : null
  const organismo = detail.organismo ?? (organismoFromTitle(feedTitle) || null)
  return detail.lines.map((line) => ({ ...line, awardId: tenderId, url: `${DETAIL_BASE}/${tenderId}`, date, organismo }))
}

/** Per-item groups and references (pure). */
export function buildItemMarkets(items: TenderItem[], lines: MarketLine[]): ItemMarket[] {
  return items.map((item) => {
    const groups = groupAwardLines(item, lines)
    // Outliers flagged and excluded from the reference (refineItemMarket).
    return refineItemMarket({
      item,
      ...groups,
      reference: null,
      sameArticleReference: referenceStats(groups.sameArticle)[0] ?? null,
    })
  })
}

// --- AI summary -----------------------------------------------------------------

/**
 * Summary of the per-item references. The prompt (lib/market/summary-prompt.ts)
 * carries only public tender and award data, plus this opportunity's own pliego
 * analysis when it exists — never other company data.
 */
async function generateSummary(input: SummaryPromptInput): Promise<string | null> {
  const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY })
  const system = SUMMARY_SYSTEM
  const user = buildMarketSummaryPrompt(input)

  try {
    const response = await client.messages.create({
      model: MODEL,
      max_tokens: 2048,
      system,
      messages: [{ role: 'user', content: user }],
    })
    return response.content
      .filter((block): block is Anthropic.TextBlock => block.type === 'text')
      .map((block) => block.text)
      .join('')
      .trim()
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    console.warn(`[CRIBAL][MERCADO] Error generando resumen IA: ${message}`)
    return null
  }
}

// --- Job ----------------------------------------------------------------------

const JOB_ERROR = 'No se pudo completar el análisis de mercado. Probá de nuevo en unos minutos.'

async function saveDoc(scope: CompanyScope, analysisId: string, doc: MarketDocV2): Promise<void> {
  await prisma.marketAnalysis.updateMany({
    where: scopedWhere(scope, { id: analysisId }),
    data: { adjudications: doc as unknown as Prisma.InputJsonValue },
  })
}

/**
 * Start a per-item market analysis in the background and return its id at
 * once. A job already running for this opportunity (heartbeat within 5
 * minutes) is reused instead of starting a second one. The caller has checked
 * MANAGE_COMPANY and the plan.
 */
export async function startMarketAnalysis(scope: CompanyScope, opportunityId: string): Promise<string> {
  const now = new Date()
  const latest = await prisma.marketAnalysis.findFirst({
    where: scopedWhere(scope, { opportunityId }),
    orderBy: { analyzedAt: 'desc' },
    select: { id: true, adjudications: true },
  })
  const latestDoc = latest ? readMarketDoc(latest.adjudications) : null
  if (latest && latestDoc && jobState(latestDoc, now) === 'running') return latest.id

  const opportunity = await prisma.opportunity.findFirst({
    where: scopedWhere(scope, { id: opportunityId }),
    select: { id: true, tenderItems: true, externalId: true, opportunityId: true },
  })
  if (!opportunity) throw new Error('Oportunidad no encontrada')
  const startItems = await loadOpportunityItems(opportunity)
  const codes = [...new Set(startItems.map((i) => i.articleCode).filter((c): c is string => Boolean(c)))]

  const analysis = await prisma.marketAnalysis.create({
    data: {
      opportunityId: opportunity.id,
      companyId: scope.companyId,
      searchKeywords: [],
      articleCodes: codes,
      adjudications: runningDoc(now) as unknown as Prisma.InputJsonValue,
      competitors: [] as unknown as Prisma.InputJsonValue,
      priceRange: { buckets: [], lastUpdated: now.toISOString() } as unknown as Prisma.InputJsonValue,
    },
    select: { id: true },
  })

  // Fire and forget: the long-running Node server (Railway) keeps the job alive
  // after the response. Failures are recorded in the document.
  void runMarketAnalysisJob(scope, opportunity.id, analysis.id).catch(async (error: unknown) => {
    const message = error instanceof Error ? error.message : String(error)
    console.error(`[CRIBAL][MERCADO] Análisis ${analysis.id} falló: ${message}`)
    const failed: MarketDocV2 = { ...runningDoc(now), status: 'error', error: JOB_ERROR, finishedAt: new Date().toISOString() }
    await saveDoc(scope, analysis.id, failed).catch(() => undefined)
  })
  return analysis.id
}

/** The job itself (exported for scripts/tests). */
export async function runMarketAnalysisJob(scope: CompanyScope, opportunityId: string, analysisId: string): Promise<void> {
  const opportunity = await prisma.opportunity.findFirst({ where: scopedWhere(scope, { id: opportunityId }) })
  if (!opportunity) throw new Error('Oportunidad no encontrada')
  const doc = runningDoc(new Date())
  const beat = async () => {
    doc.heartbeatAt = new Date().toISOString()
    await saveDoc(scope, analysisId, doc)
  }

  // Items with their characteristics completed from global_tenders, so the
  // grouping by characteristics works for copies written before they were parsed.
  const items = await loadOpportunityItems(opportunity)
  const codes = [...new Set(items.map((i) => i.articleCode).filter((c): c is string => Boolean(c)))]
  const ownTenderId = arceTenderId(opportunity)

  // This very tender: when already adjudicated, its lines are shown apart
  // ("Resultado de este llamado") and never used as a comparable.
  const ownHtml = await getOrFetchDetailHtml(ownTenderId, `${DETAIL_BASE}/${ownTenderId}`)
  if (ownHtml && adjudicationState(ownHtml)) {
    doc.ownResult = marketLines(ownTenderId, parseAdjudicationDetail(ownHtml), opportunity.title)
  }

  // Leads: the award feed of each article code.
  const feeds: CodeFeed[] = []
  // Codes whose feed could not be read: said as such, never as "ARCE no tiene".
  const unreadFeeds = new Set<string>()
  for (const code of codes) {
    await delay(ARCE_PACE_MS)
    const leads = await readArticleFeed(code)
    if (leads === null) unreadFeeds.add(code)
    feeds.push({ code, leads: leads ?? [] })
  }
  // Fair share among every article code of the call (round-robin), within a
  // budget that grows with the number of codes (max(40, 4 × codes), ceiling 200).
  const leads = pickLeads(feeds, ownTenderId, { total: awardBudget(codes.length, budgetCeiling()) })
  const doneIds = new Set<string>()
  const analysedIds = new Set<string>()
  doc.progress = { done: 0, total: leads.length, codesDone: codesDone(feeds, leads, doneIds), codesTotal: codes.length }
  await beat()

  const lines: MarketLine[] = []
  const parsed: ParsedAdjudication[] = []
  for (const lead of leads) {
    await delay(ARCE_PACE_MS)
    // Shared cache: the same award page is downloaded once a day for everyone.
    const html = await getOrFetchDetailHtml(lead.tenderId, lead.url)
    if (html) {
      const detail = parseAdjudicationDetail(html)
      lines.push(...marketLines(lead.tenderId, detail, lead.feedTitle))
      const organismo = detail.organismo ?? organismoFromTitle(lead.feedTitle)
      parsed.push({
        detail,
        record: {
          tenderId: lead.tenderId,
          organismo,
          objeto: lead.feedTitle || opportunity.title,
          adjudicatedTo: detail.lines.find((l) => l.supplier.name)?.supplier.name ?? 'Sin datos',
          unitPrice: null,
          unit: null,
          amount: detail.totalAmount,
          currency: detail.currency,
          date: detail.purchaseDate ? detail.purchaseDate.toISOString() : null,
          url: lead.url,
        },
      })
    }
    if (html) analysedIds.add(lead.tenderId)
    doneIds.add(lead.tenderId)
    doc.progress.done++
    doc.progress.codesDone = codesDone(feeds, leads, doneIds)
    await beat()
  }

  doc.items = buildItemMarkets(items, lines)
  doc.awardsAnalysed = parsed.length
  doc.codes = codeCoverage(feeds, ownTenderId, analysedIds)
  for (const code of unreadFeeds) doc.codes[code] = { ...doc.codes[code], feedError: true }
  doc.awardsAvailable = availableAwards(feeds, ownTenderId)
  const competitors = buildCompetitorMap(parsed, codes)
  const summary = await generateSummary({
    title: opportunity.title,
    organismo: opportunity.organismo ?? '',
    items: doc.items,
    competitors,
    conditions: await conditionsForPrompt(opportunity),
  })

  doc.status = 'done'
  doc.finishedAt = new Date().toISOString()
  doc.heartbeatAt = doc.finishedAt
  const priceRange = { buckets: [], lastUpdated: doc.finishedAt }
  await prisma.marketAnalysis.updateMany({
    where: scopedWhere(scope, { id: analysisId }),
    data: {
      adjudications: doc as unknown as Prisma.InputJsonValue,
      competitors: competitors as unknown as Prisma.InputJsonValue,
      priceRange: priceRange as unknown as Prisma.InputJsonValue,
      adjudicationsFound: parsed.length,
      competitorsFound: competitors.length,
      summary,
    },
  })
  await prisma.opportunity.update({
    where: scopedWhere(scope, { id: opportunity.id }),
    data: {
      marketAnalyzedAt: new Date(),
      // An ARRAY (as before): fix:stale-open reads an OBJECT here as "the
      // enrichment saw a resolution".
      similarAdjudications: doc.items.flatMap((m) => m.exact) as unknown as Prisma.InputJsonValue,
      competitorMap: competitors as unknown as Prisma.InputJsonValue,
      priceIntelligence: priceRange as unknown as Prisma.InputJsonValue,
      marketSummary: summary,
    },
  })
  console.log(
    `[CRIBAL][MERCADO] Análisis por ítem completado para ${opportunity.title}: ${parsed.length} adjudicaciones, ${lines.length} líneas, ${items.length} ítems`
  )
}

// --- "Analizar este artículo" (one article code, added to the analysis) ------

const ARTICLE_JOB_ERROR = 'No se pudo analizar este artículo. Probá de nuevo en unos minutos.'

/** Read the analysis document, change it and save it (fresh read: other writers may have run). */
async function updateDoc(scope: CompanyScope, analysisId: string, change: (doc: MarketDocV2) => void): Promise<MarketDocV2 | null> {
  const row = await prisma.marketAnalysis.findFirst({
    where: scopedWhere(scope, { id: analysisId }),
    select: { adjudications: true },
  })
  const doc = row ? readMarketDoc(row.adjudications) : null
  if (!doc) return null
  change(doc)
  doc.version = MARKET_DOC_VERSION
  await saveDoc(scope, analysisId, doc)
  return doc
}

/** Every award already in the document (any item, any group). */
function knownAwardIds(doc: MarketDocV2): Set<string> {
  const ids = new Set<string>()
  for (const m of doc.items) {
    for (const l of [...m.exact, ...m.sameArticle, ...m.excluded.map((e) => e.line)]) ids.add(l.awardId)
  }
  return ids
}

/**
 * Analyse ONE article code more (up to PER_CODE awards not analysed yet) and
 * add them to the latest finished analysis, keeping everything else. The
 * "running" mark is saved before returning; the job runs in the background.
 * The caller has checked MANAGE_COMPANY and the plan.
 */
export async function startArticleAnalysis(scope: CompanyScope, opportunityId: string, code: string): Promise<string> {
  const latest = await prisma.marketAnalysis.findFirst({
    where: scopedWhere(scope, { opportunityId }),
    orderBy: { analyzedAt: 'desc' },
    select: { id: true, adjudications: true },
  })
  const doc = latest ? readMarketDoc(latest.adjudications) : null
  if (!latest || !doc || doc.status !== 'done') throw new Error('No hay un análisis de mercado terminado para completar')
  if (!doc.items.some((m) => m.item.articleCode === code)) throw new Error('Ese artículo no está en el llamado')
  const now = new Date()
  if (articleJobState(doc.articleJobs?.[code], now) === 'running') return latest.id

  const iso = now.toISOString()
  await updateDoc(scope, latest.id, (d) => {
    d.articleJobs = { ...d.articleJobs, [code]: { status: 'running', startedAt: iso, heartbeatAt: iso, error: null } }
  })
  void runArticleJob(scope, opportunityId, latest.id, code).catch(async (error: unknown) => {
    const message = error instanceof Error ? error.message : String(error)
    console.error(`[CRIBAL][MERCADO] Artículo ${code} del análisis ${latest.id} falló: ${message}`)
    await updateDoc(scope, latest.id, (d) => {
      const job = d.articleJobs?.[code]
      d.articleJobs = { ...d.articleJobs, [code]: { ...(job ?? { startedAt: iso }), status: 'error', heartbeatAt: new Date().toISOString(), error: ARTICLE_JOB_ERROR } }
    }).catch(() => undefined)
  })
  return latest.id
}

/** The job itself (exported for scripts/tests). */
export async function runArticleJob(scope: CompanyScope, opportunityId: string, analysisId: string, code: string): Promise<void> {
  const opportunity = await prisma.opportunity.findFirst({ where: scopedWhere(scope, { id: opportunityId }) })
  if (!opportunity) throw new Error('Oportunidad no encontrada')
  const ownTenderId = arceTenderId(opportunity)
  const start = await updateDoc(scope, analysisId, () => undefined)
  if (!start) throw new Error('Análisis no encontrado')
  const known = knownAwardIds(start)

  await delay(ARCE_PACE_MS)
  const leads = await readArticleFeed(code)
  if (leads === null) throw new Error(`No se pudo leer el feed del artículo ${code}`)
  const picked = pickLeads([{ code, leads: leads.filter((l) => !known.has(l.tenderId)) }], ownTenderId, { total: PER_CODE })

  const lines: MarketLine[] = []
  const analysedIds = new Set<string>()
  for (const lead of picked) {
    await delay(ARCE_PACE_MS)
    const html = await getOrFetchDetailHtml(lead.tenderId, lead.url)
    if (html) {
      lines.push(...marketLines(lead.tenderId, parseAdjudicationDetail(html), lead.feedTitle))
      analysedIds.add(lead.tenderId)
    }
    await updateDoc(scope, analysisId, (d) => {
      const job = d.articleJobs?.[code]
      if (job) job.heartbeatAt = new Date().toISOString()
    })
  }

  await updateDoc(scope, analysisId, (d) => mergeArticleAnalysis(d, { code, feed: leads, lines, analysedIds, ownTenderId }))
}

/**
 * Add one article's new award lines to an analysis (pure, in place): only the
 * items of that code are regrouped — their previous lines plus the new ones —
 * every other item stays as it was; the code's coverage, the analysed count
 * and the article job are updated.
 */
export function mergeArticleAnalysis(
  doc: MarketDocV2,
  add: { code: string; feed: AwardLead[]; lines: MarketLine[]; analysedIds: ReadonlySet<string>; ownTenderId: string }
): void {
  doc.items = doc.items.map((m) => {
    if (m.item.articleCode !== add.code) return m
    const previous = [...m.exact, ...m.sameArticle, ...m.excluded.map((e) => e.line)]
    return buildItemMarkets([m.item], [...previous, ...add.lines])[0]
  })
  const known = new Set([...knownAwardIds(doc), ...add.analysedIds])
  doc.codes = { ...doc.codes, ...codeCoverage([{ code: add.code, leads: add.feed }], add.ownTenderId, known) }
  doc.awardsAnalysed += add.analysedIds.size
  if (doc.articleJobs) delete doc.articleJobs[add.code]
}
