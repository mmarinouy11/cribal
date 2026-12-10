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
  characteristicsLabel,
  type MarketLine,
} from '@/lib/market/award-matching'
import { jobState, readMarketDoc, refineItemMarket, runningDoc, type ItemMarket, type MarketDocV2 } from '@/lib/market/analysis-doc'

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
/** Award pages per article code, and in total, per analysis. */
export const MAX_AWARDS_PER_CODE = 10
export const MAX_AWARDS_TOTAL = 40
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

export interface AwardLead {
  tenderId: string
  url: string
  feedTitle: string
}

/** ARCE's award feed filtered by article code (newest first). */
function articleFeedUrl(code: string): string {
  return `${RSS_BASE}/tipo-doc/C/tipo-fecha/PUB/filtro-cat/CAT/cod-articulo/${encodeURIComponent(code)}/tipo-orden/DESC`
}

/**
 * Pick the award pages to analyse: per article code at most `perCode`, in
 * total at most `total`, newest first, each award once, never the
 * opportunity's own tender. Pure (the feeds are already read).
 */
export function pickLeads(
  feeds: { code: string; leads: AwardLead[] }[],
  ownTenderId: string,
  perCode = MAX_AWARDS_PER_CODE,
  total = MAX_AWARDS_TOTAL
): AwardLead[] {
  const picked: AwardLead[] = []
  const seen = new Set<string>([ownTenderId])
  for (const feed of feeds) {
    let fromThisCode = 0
    for (const lead of feed.leads) {
      if (picked.length >= total || fromThisCode >= perCode) break
      if (seen.has(lead.tenderId)) continue
      seen.add(lead.tenderId)
      picked.push(lead)
      fromThisCode++
    }
  }
  return picked
}

async function readArticleFeed(code: string): Promise<AwardLead[]> {
  const xml = await fetchArceHtml(articleFeedUrl(code))
  if (!xml) return []
  try {
    const feed = await new Parser().parseString(xml)
    return (feed.items ?? []).flatMap((item) => {
      const id = item.link?.match(/\/id\/(\d+)/)?.[1]
      return id ? [{ tenderId: id, url: `${DETAIL_BASE}/${id}`, feedTitle: item.title ?? '' }] : []
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    console.warn(`[CRIBAL][MERCADO] Error leyendo el feed del artículo ${code}: ${message}`)
    return []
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

function money(n: number, currency: string): string {
  return `${currency} ${n.toLocaleString('es-UY', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

/**
 * Summary of the per-item references. The prompt carries only public tender
 * and award data (items, award prices, suppliers) — never the company's data.
 */
async function generateSummary(
  title: string,
  organismo: string,
  itemMarkets: ItemMarket[],
  competitors: CompetitorProfile[]
): Promise<string | null> {
  const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY })
  const system = `Sos un analista de inteligencia de mercado para licitaciones del Estado uruguayo.
Analizás precios históricos de adjudicaciones, ítem por ítem, para ayudar a preparar ofertas competitivas.

Respondé SOLO en español. Sé concreto y accionable. Los precios son unitarios SIN IVA.`

  const itemLines = itemMarkets
    .map((m) => {
      const head = `Ítem ${m.item.itemNumber}: ${m.item.name}${
        characteristicsLabel(m.item.characteristics) ? ` (${characteristicsLabel(m.item.characteristics)})` : ''
      } — cantidad ${m.item.quantity ?? 'sin dato'}`
      const ref = m.reference
        ? `mismas características: mediana ${money(m.reference.median, m.reference.currency)} por ${m.reference.unit}, última ${money(m.reference.last.price, m.reference.currency)}, rango ${money(m.reference.min, m.reference.currency)}–${money(m.reference.max, m.reference.currency)}, ${m.reference.n} precios`
        : 'sin adjudicaciones con las mismas características'
      const other = m.sameArticleReference
        ? `; mismo artículo con otras características: mediana ${money(m.sameArticleReference.median, m.sameArticleReference.currency)} (${m.sameArticleReference.n} precios)`
        : ''
      const offered = [...new Set(m.exact.map((l) => l.variation).filter((v): v is string => Boolean(v)))].slice(0, 5)
      return `- ${head}\n  ${ref}${other}${offered.length ? `\n  Ofrecido antes: ${offered.join('; ')}` : ''}`
    })
    .join('\n')

  const competitorLines = competitors
    .slice(0, 8)
    .map((c) => `- ${c.name}: ganó ${c.timesWon} de ${c.timesParticipated}, organismos: ${c.organisms.slice(0, 3).join(', ')}`)
    .join('\n')

  const user = `Licitación: ${title}
Organismo: ${organismo}

Referencias de precio por ítem (adjudicaciones recientes del mismo artículo):
${itemLines || 'Sin ítems.'}

Proveedores que ganaron estos artículos:
${competitorLines || 'Sin datos.'}

IMPORTANTE: compará siempre por ítem y por unidad; nunca mezcles monedas ni unidades. Si un ítem no tiene referencias, decilo.

Generá un análisis con:
1. Lectura de precios por ítem (dónde hay referencia sólida y dónde no)
2. Principales competidores y qué ofrecieron
3. Estrategia de precio recomendada por ítem
4. Riesgos o advertencias

Máximo 450 palabras. Formato: secciones con títulos en negrita.`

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
  const feeds: { code: string; leads: AwardLead[] }[] = []
  for (const code of codes) {
    await delay(ARCE_PACE_MS)
    feeds.push({ code, leads: await readArticleFeed(code) })
  }
  const leads = pickLeads(feeds, ownTenderId)
  doc.progress = { done: 0, total: leads.length }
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
    doc.progress.done++
    await beat()
  }

  doc.items = buildItemMarkets(items, lines)
  doc.awardsAnalysed = parsed.length
  const competitors = buildCompetitorMap(parsed, codes)
  const summary = await generateSummary(opportunity.title, opportunity.organismo ?? '', doc.items, competitors)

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
