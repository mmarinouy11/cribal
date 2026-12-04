import Parser from 'rss-parser'
import Anthropic from '@anthropic-ai/sdk'
import type { MarketAnalysis, Prisma } from '@prisma/client'
import { prisma } from '@/lib/db/prisma'
import { scopedWhere, type CompanyScope } from '@/lib/authz/guards'
import { fetchArceHtml, delay } from './fetch-arce'
import { parseAdjudicationDetail, type TenderItem } from './arce-parser'

const RSS_BASE = 'https://www.comprasestatales.gub.uy/consultas/rss/tipo-pub/ADJ'
const DETAIL_BASE = 'https://www.comprasestatales.gub.uy/consultas/detalle/id'
const MODEL = 'claude-sonnet-4-6'
// The article-code feed now returns a small, precisely-filtered set (tens of
// items), so we fetch the full set for a meaningful price sample and only cap
// detail-page fetches to bound runtime.
const MAX_DETAILS = 25
const USER_AGENT = 'Mozilla/5.0 (compatible; Cribal/1.0)'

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
 * A price sample for a single unit of measure and currency. A price per hour and
 * an annual contract are not comparable, so statistics are never computed across
 * units — each bucket stands alone.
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

const MIN_BUCKET_SAMPLES = 3

const STOPWORDS = new Set([
  'para',
  'con',
  'del',
  'los',
  'las',
  'por',
  'una',
  'que',
  'servicio',
  'servicios',
  'llamado',
  'compra',
  'licitacion',
  'licitación',
  'obras',
  'the',
])

function extractKeywords(title: string, description: string): string[] {
  const words = `${title} ${description}`
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 5 && !STOPWORDS.has(w))

  const seen = new Set<string>()
  const unique: string[] = []
  for (const word of words) {
    if (seen.has(word)) continue
    seen.add(word)
    unique.push(word)
    if (unique.length >= 5) break
  }
  return unique
}

function tenderItemsFromJson(value: Prisma.JsonValue | null): TenderItem[] {
  if (!Array.isArray(value)) return []
  return value.filter(
    (item) => typeof item === 'object' && item !== null && !Array.isArray(item)
  ) as unknown as TenderItem[]
}

function extractTenderId(url: string): string | null {
  const match = url.match(/\/id\/(\d+)/)
  return match ? match[1] : null
}

function organismoFromTitle(title: string): string {
  const parts = title.split('|')
  return parts.length > 1 ? parts[parts.length - 1].trim() : ''
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0
  const idx = (p / 100) * (sorted.length - 1)
  const lo = Math.floor(idx)
  const hi = Math.ceil(idx)
  if (lo === hi) return sorted[lo]
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo)
}

interface AdjudicationLead {
  tenderId: string
  url: string
  feedTitle: string
}

interface CollectResult {
  leads: AdjudicationLead[]
  usedKeywordFallback: boolean
}

async function readFeeds(parser: Parser, feeds: string[]): Promise<AdjudicationLead[]> {
  const leads: AdjudicationLead[] = []
  const seen = new Set<string>()

  for (const feed of feeds) {
    try {
      const parsed = await parser.parseURL(feed)
      for (const item of parsed.items ?? []) {
        const id = extractTenderId(item.link ?? '')
        if (id && !seen.has(id)) {
          seen.add(id)
          leads.push({ tenderId: id, url: `${DETAIL_BASE}/${id}`, feedTitle: item.title ?? '' })
        }
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      console.warn(`[CRIBAL][MERCADO] Error en feed ${feed}: ${message}`)
    }
    if (leads.length >= MAX_DETAILS) break
  }

  return leads
}

/**
 * Collect historical adjudications to analyse. Article codes are the primary
 * search parameter: a code identifies the exact good/service (e.g. 13175 =
 * MANTENIMIENTO DE SOFTWARE), so its adjudications stay within the same sector.
 * Keyword search is only a fallback — it matches titles across unrelated sectors
 * (tourism, construction, medical) and is used when the opportunity carries no
 * article codes or the code feeds return nothing.
 */
async function collectAdjudicationUrls(
  articleCodes: string[],
  keywords: string[]
): Promise<CollectResult> {
  const parser = new Parser({ headers: { 'User-Agent': USER_AGENT }, timeout: 30000 })

  // The `/articulo/{code}` parameter is silently ignored by ARCE — that feed
  // returns the 1000 most recent adjudications across all sectors. The pattern
  // below (verified against ARCE's own search UI) actually filters by article
  // code: e.g. cod-articulo/13175 returns only software-maintenance results.
  const articleFeeds = articleCodes.map(
    (code) =>
      `${RSS_BASE}/tipo-doc/C/tipo-fecha/PUB/filtro-cat/CAT/cod-articulo/${encodeURIComponent(
        code
      )}/tipo-orden/DESC`
  )
  let leads = await readFeeds(parser, articleFeeds)
  let usedKeywordFallback = false

  if (leads.length === 0 && keywords.length > 0) {
    const keywordFeeds = keywords.map((kw) => `${RSS_BASE}/texto/${encodeURIComponent(kw)}`)
    leads = await readFeeds(parser, keywordFeeds)
    usedKeywordFallback = true
  }

  return { leads: leads.slice(0, MAX_DETAILS), usedKeywordFallback }
}

function buildCompetitorMap(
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

function buildPriceIntelligence(
  adjudications: ParsedAdjudication[],
  articleCodes: string[]
): PriceIntelligence {
  const codeSet = new Set(articleCodes)

  // Group matching unit prices by "{currency}|{unit}" (e.g. "UYU|HORA",
  // "UYU|MENSUAL"). Mixing units or currencies would corrupt the statistics, so
  // each combination gets its own bucket.
  const groups = new Map<string, { unit: string; currency: string; prices: number[] }>()
  for (const adj of adjudications) {
    for (const item of adj.detail.adjudicatedItems) {
      const matches = codeSet.size === 0 || (item.articleCode && codeSet.has(item.articleCode))
      if (!matches || item.unitPriceNoTax === null) continue
      const unit = (item.unit ?? 'SIN UNIDAD').toUpperCase()
      const key = `${item.currency}|${unit}`
      const group = groups.get(key) ?? { unit, currency: item.currency, prices: [] }
      group.prices.push(item.unitPriceNoTax)
      groups.set(key, group)
    }
  }

  const buckets: PriceBucket[] = []
  for (const group of groups.values()) {
    // Drop under-sampled buckets rather than merging them — a range built from
    // one or two points is misleading.
    if (group.prices.length < MIN_BUCKET_SAMPLES) continue
    const sorted = [...group.prices].sort((a, b) => a - b)
    const sum = sorted.reduce((acc, n) => acc + n, 0)
    buckets.push({
      unit: group.unit,
      currency: group.currency,
      sampleSize: sorted.length,
      unitPrices: sorted,
      min: sorted[0],
      max: sorted[sorted.length - 1],
      average: Math.round(sum / sorted.length),
      median: Math.round(percentile(sorted, 50)),
      suggestedRange: {
        low: Math.round(percentile(sorted, 25)),
        high: Math.round(percentile(sorted, 75)),
      },
    })
  }

  buckets.sort((a, b) => b.sampleSize - a.sampleSize)
  return { buckets, lastUpdated: new Date().toISOString() }
}

interface ParsedAdjudication {
  record: AdjudicationRecord
  detail: ReturnType<typeof parseAdjudicationDetail>
}

async function generateSummary(
  title: string,
  organismo: string,
  items: TenderItem[],
  adjudications: AdjudicationRecord[],
  competitors: CompetitorProfile[],
  price: PriceIntelligence,
  keywordFallback: boolean
): Promise<string | null> {
  const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY })

  const system = `Sos un analista de inteligencia de mercado para licitaciones del Estado uruguayo.
Analizás datos históricos de adjudicaciones para ayudar a empresas a preparar ofertas competitivas.

Respondé SOLO en español. Sé concreto y accionable.`

  // When the search fell back to keywords, the sample may mix unrelated sectors,
  // so the analysis must flag that its competitors and prices are unreliable.
  const fallbackWarning = keywordFallback
    ? `⚠️ ADVERTENCIA: Estos resultados provienen de una búsqueda por palabras clave, no por código de artículo. Los competidores y precios pueden incluir sectores no relacionados. Aclará esta limitación de forma destacada al inicio del análisis.\n\n`
    : ''

  // Prices are grouped by unit of measure. Different units are not comparable, so
  // the recommendation must reference the right unit.
  const priceLines =
    price.buckets.length > 0
      ? price.buckets
          .map(
            (b) =>
              `- Por ${b.unit} (${b.sampleSize} muestras, ${b.currency}): rango sugerido ${b.suggestedRange.low}–${b.suggestedRange.high}, mediana ${b.median}, mín ${b.min}, máx ${b.max}`
          )
          .join('\n')
      : 'Muestra insuficiente para estimar precios: ningún grupo por unidad de medida alcanzó las 3 muestras mínimas.'

  const user = `${fallbackWarning}Oportunidad: ${title}
Organismo: ${organismo}
Ítems: ${JSON.stringify(items)}

Adjudicaciones similares encontradas (${adjudications.length}):
${JSON.stringify(adjudications)}

Competidores identificados:
${JSON.stringify(competitors)}

Inteligencia de precios por unidad de medida:
${priceLines}

IMPORTANTE: los precios están agrupados por unidad de medida (HORA, MENSUAL, UNIDAD, etc.). Nunca compares precios de distintas unidades y referí siempre la unidad correspondiente en tu recomendación de precio.

Generá un análisis de mercado con:
1. Resumen del mercado para este tipo de licitación
2. Principales competidores y su perfil (fortalezas, historial)
3. Estrategia de precio recomendada basada en datos históricos
4. Organismos clave donde esta empresa licita
5. Recomendaciones estratégicas para esta oferta específica

Máximo 500 palabras. Formato: secciones con títulos en negrita.`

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

/**
 * Run an on-demand market analysis for an opportunity: search historical
 * adjudications, map competitors, estimate price ranges and generate a Claude
 * summary. Partial failures are tolerated — whatever was collected is saved.
 */
export async function analyzeMarket(
  scope: CompanyScope,
  opportunityId: string
): Promise<MarketAnalysis> {
  const opportunity = await prisma.opportunity.findFirst({
    where: scopedWhere(scope, { id: opportunityId }),
  })
  if (!opportunity) throw new Error('Oportunidad no encontrada')

  // Step 1 — search parameters.
  const items = tenderItemsFromJson(opportunity.tenderItems)
  const articleCodes = items
    .map((item) => item.articleCode)
    .filter((code): code is string => Boolean(code))
  const keywords = extractKeywords(opportunity.title, opportunity.description ?? '')

  // Step 2 — collect and parse historical adjudications.
  const { leads, usedKeywordFallback } = await collectAdjudicationUrls(articleCodes, keywords)
  const codeSet = new Set(articleCodes)
  const parsed: ParsedAdjudication[] = []

  for (const lead of leads) {
    await delay(300)
    const html = await fetchArceHtml(lead.url)
    if (!html) continue
    const detail = parseAdjudicationDetail(html)
    // Prefer the item that matches the opportunity's article code so the record's
    // unit price and provider describe the comparable good/service.
    const matchItem =
      detail.adjudicatedItems.find((i) => i.articleCode && codeSet.has(i.articleCode)) ??
      detail.adjudicatedItems[0]
    const winner =
      matchItem?.providerName ||
      detail.adjudicatedItems.map((i) => i.providerName).find(Boolean) ||
      'Sin datos'
    parsed.push({
      detail,
      record: {
        tenderId: lead.tenderId,
        // Organismo comes from the adjudication page itself; only fall back to
        // the feed title when the page has no recognisable label.
        organismo: detail.organismo ?? organismoFromTitle(lead.feedTitle),
        objeto: lead.feedTitle || opportunity.title,
        adjudicatedTo: winner,
        unitPrice: matchItem?.unitPriceNoTax ?? null,
        unit: matchItem?.unit ?? null,
        amount: detail.totalAmount,
        currency: matchItem?.currency ?? detail.currency,
        date: detail.purchaseDate ? detail.purchaseDate.toISOString() : null,
        url: lead.url,
      },
    })
  }

  // Steps 3 & 4 — competitor map and price intelligence, both restricted to the
  // opportunity's article codes so cross-sector noise never leaks in.
  const competitors = buildCompetitorMap(parsed, articleCodes)
  const price = buildPriceIntelligence(parsed, articleCodes)
  const adjudicationRecords = parsed.map((p) => p.record)

  // Step 5 — Claude summary.
  const summary = await generateSummary(
    opportunity.title,
    opportunity.organismo ?? '',
    items,
    adjudicationRecords,
    competitors,
    price,
    usedKeywordFallback
  )

  // Step 6 — persist.
  const analysis = await prisma.marketAnalysis.create({
    data: {
      opportunityId: opportunity.id,
      companyId: scope.companyId,
      searchKeywords: keywords,
      articleCodes,
      adjudicationsFound: adjudicationRecords.length,
      competitorsFound: competitors.length,
      adjudications: adjudicationRecords as unknown as Prisma.InputJsonValue,
      competitors: competitors as unknown as Prisma.InputJsonValue,
      priceRange: price as unknown as Prisma.InputJsonValue,
      summary,
    },
  })

  await prisma.opportunity.update({
    where: scopedWhere(scope, { id: opportunity.id }),
    data: {
      marketAnalyzedAt: new Date(),
      similarAdjudications: adjudicationRecords as unknown as Prisma.InputJsonValue,
      competitorMap: competitors as unknown as Prisma.InputJsonValue,
      priceIntelligence: price as unknown as Prisma.InputJsonValue,
      marketSummary: summary,
    },
  })

  console.log(
    `[CRIBAL][MERCADO] Análisis completado para ${opportunity.title}: ${adjudicationRecords.length} adjudicaciones, ${competitors.length} competidores`
  )

  return analysis
}
