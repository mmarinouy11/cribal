import Parser from 'rss-parser'
import type { Prisma } from '@prisma/client'
import { prisma } from '../db/prisma'
import { arceFetch } from '../scraper/arce-http'
import { fetchArceHtml, fetchArceRead } from '../scraper/fetch-arce'
import { fetchRssFeeds, type FeedStatus, type FetchResult, type RssItem } from './fetcher'
import { normalize } from './normalizer'
import { aiCacheKey } from './ai-cache-key'
import { isGenericText, parseClosingFromText } from './generic-text'
import type { TenderItemsForMatch } from './keywordFilter'
import type { TenderMatchData } from './match-text'
import { extractBuyObject, parseTenderDetail, type TenderItem } from '../scraper/arce-parser'
import {
  ENRICH_CONCURRENCY,
  ENRICH_MAX_CONSECUTIVE_FAILURES,
  ENRICH_BUDGET_MS,
  ENRICH_MAX_PER_PASS,
  ENRICH_TIMEOUT_MS,
  enrichLogLine,
  forEachConcurrent,
  selectForEnrichment,
  withRetry,
  type EnrichStats,
} from './item-enrichment'
import { closingFacts, type ClosingFacts } from './closed-filter'

// Shared, company-independent ingestion. The daily pipeline downloads each ARCE
// feed and tender page once and reuses the result across every company, instead
// of hitting ARCE once per company. Everything here is additive and has a direct
// fallback, so the per-company pipeline keeps working even if these tables are
// empty (e.g. a manual single-company run with no prior global ingestion).

const USER_AGENT = 'Mozilla/5.0 (compatible; Cribal/1.0)'
const FETCH_TIMEOUT_MS = 30_000
// ~1 request / 1.5s, concurrency 1: gentle with ARCE during the global pass.
export const INTER_REQUEST_DELAY_MS = 1_500
// A feed fetched within this window is reused without any request (covers the
// several-companies-in-one-run case).
export const FEED_FRESH_TTL_MS = 6 * 60 * 60 * 1000 // 6h
// Tender detail / HTML considered fresh for a day (re-scraped only after it).
export const DETAIL_FRESH_TTL_MS = 24 * 60 * 60 * 1000 // 24h
// Postgres advisory-lock key for the single global ingestion pass.
const INGESTION_LOCK_KEY = 472900137

const parser = new Parser({ timeout: FETCH_TIMEOUT_MS })

export function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

// ---------------------------------------------------------------------------
// Pure helpers (unit-tested — no DB, no network)
// ---------------------------------------------------------------------------

/** Whether a cached value fetched at `fetchedAt` is still fresh at `now`. */
export function isFresh(fetchedAt: Date | null, now: Date, ttlMs: number): boolean {
  if (!fetchedAt) return false
  return now.getTime() - fetchedAt.getTime() < ttlMs
}

/** Conditional-request headers built from a feed-cache row. */
export function conditionalHeaders(
  cache: { etag: string | null; lastModified: string | null } | null
): Record<string, string> {
  const headers: Record<string, string> = { 'User-Agent': USER_AGENT }
  if (cache?.etag) headers['If-None-Match'] = cache.etag
  if (cache?.lastModified) headers['If-Modified-Since'] = cache.lastModified
  return headers
}

// Cache keys live in a pure module (tenant rule unit-tested there).
export { contentHash } from './ai-cache-key'

/** Map a raw rss-parser item to our RssItem shape (mirrors fetcher.ts). */
function toRssItem(raw: Parser.Item & { [key: string]: unknown }, sourceFeed: string): RssItem {
  const link = (raw.link as string) ?? ''
  const guid = (raw.guid as string) ?? link
  return {
    title: (raw.title as string) ?? '',
    link,
    guid,
    pubDate: (raw.pubDate as string) ?? '',
    content: (raw.content as string) ?? (raw['content:encoded'] as string) ?? '',
    contentSnippet: (raw.contentSnippet as string) ?? '',
    sourceFeed,
  }
}

function toRssItems(items: Prisma.JsonValue | null | undefined): RssItem[] {
  if (!Array.isArray(items)) return []
  return items as unknown as RssItem[]
}

// ---------------------------------------------------------------------------
// Advisory lock (one global ingestion pass at a time)
// ---------------------------------------------------------------------------

async function tryAcquireLock(): Promise<boolean> {
  const rows = await prisma.$queryRaw<{ locked: boolean }[]>`
    SELECT pg_try_advisory_lock(${INGESTION_LOCK_KEY}) AS locked`
  return rows[0]?.locked === true
}

async function releaseLock(): Promise<void> {
  await prisma.$queryRaw`SELECT pg_advisory_unlock(${INGESTION_LOCK_KEY})`
}

// ---------------------------------------------------------------------------
// Feeds
// ---------------------------------------------------------------------------

export interface FeedFetchOutcome {
  url: string
  ok: boolean
  fromCache: boolean // served from a fresh cache or a 304 (not re-downloaded)
  items: RssItem[]
  status: number
  error?: string
}

/**
 * Fetch one feed with conditional requests, backed by the FeedCache row. Reuses
 * the cached body when the cache is fresh or ARCE answers 304; on a network/HTTP
 * error it falls back to the last cached items so a company can still process
 * what was saved.
 */
export async function fetchFeedConditional(url: string, now: Date = new Date()): Promise<FeedFetchOutcome> {
  const cache = await prisma.feedCache.findUnique({ where: { url } })

  // Very fresh → skip the network entirely.
  if (cache && isFresh(cache.lastFetchedAt, now, FEED_FRESH_TTL_MS) && cache.itemsJson) {
    return { url, ok: true, fromCache: true, items: toRssItems(cache.itemsJson), status: cache.lastStatus ?? 200 }
  }

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS)
  try {
    const response = await arceFetch(url, {
      headers: conditionalHeaders(cache),
      cache: 'no-store',
      signal: controller.signal,
    })

    // 304 Not Modified → reuse cached items, just bump lastFetchedAt.
    if (response.status === 304 && cache?.itemsJson) {
      await prisma.feedCache.update({ where: { url }, data: { lastFetchedAt: now, lastStatus: 304 } })
      return { url, ok: true, fromCache: true, items: toRssItems(cache.itemsJson), status: 304 }
    }

    if (!response.ok) {
      await prisma.feedCache.upsert({
        where: { url },
        create: { url, lastFetchedAt: now, lastStatus: response.status },
        update: { lastFetchedAt: now, lastStatus: response.status },
      })
      const items = toRssItems(cache?.itemsJson)
      return { url, ok: false, fromCache: items.length > 0, items, status: response.status, error: `HTTP ${response.status}` }
    }

    const xml = await response.text()
    const parsed = await parser.parseString(xml)
    const items = (parsed.items ?? []).map((raw) => toRssItem(raw, url))
    const etag = response.headers.get('etag')
    const lastModified = response.headers.get('last-modified')
    await prisma.feedCache.upsert({
      where: { url },
      create: {
        url,
        etag,
        lastModified,
        lastFetchedAt: now,
        lastStatus: 200,
        itemsJson: items as unknown as Prisma.InputJsonValue,
        itemCount: items.length,
      },
      update: {
        etag,
        lastModified,
        lastFetchedAt: now,
        lastStatus: 200,
        itemsJson: items as unknown as Prisma.InputJsonValue,
        itemCount: items.length,
      },
    })
    return { url, ok: true, fromCache: false, items, status: 200 }
  } catch (error) {
    const message = error instanceof Error && error.name === 'AbortError'
      ? `Timeout tras ${FETCH_TIMEOUT_MS / 1000}s`
      : error instanceof Error
        ? error.message
        : String(error)
    await prisma.feedCache.upsert({
      where: { url },
      create: { url, lastFetchedAt: now, lastStatus: 0 },
      update: { lastFetchedAt: now, lastStatus: 0 },
    })
    const items = toRssItems(cache?.itemsJson)
    return { url, ok: false, fromCache: items.length > 0, items, status: 0, error: message }
  } finally {
    clearTimeout(timer)
  }
}

/** Cached items for a feed, or null when there is no usable cache entry. */
export async function getCachedFeedItems(url: string): Promise<RssItem[] | null> {
  const cache = await prisma.feedCache.findUnique({ where: { url } })
  if (!cache || !cache.itemsJson) return null
  if (cache.lastStatus !== 200 && cache.lastStatus !== 304) return null
  return toRssItems(cache.itemsJson)
}

/** Fresh cached items for a feed (within the TTL), or null. */
async function getFreshCachedFeed(url: string, now: Date): Promise<RssItem[] | null> {
  const cache = await prisma.feedCache.findUnique({ where: { url } })
  if (!cache || !cache.itemsJson) return null
  if (cache.lastStatus !== 200 && cache.lastStatus !== 304) return null
  if (!isFresh(cache.lastFetchedAt, now, FEED_FRESH_TTL_MS)) return null
  return toRssItems(cache.itemsJson)
}

/**
 * Feeds for a single company's run: served from the shared cache when it is
 * fresh (the usual case right after the global ingestion pass), and fetched
 * directly — with the normal retry/backoff path — only for feeds the cache does
 * not already hold. This is what makes several companies in one cron pass share
 * a single download per feed, while a manual single-company run still works with
 * no prior ingestion. Items are deduplicated by guid (falling back to link).
 */
export async function fetchCompanyFeeds(feeds: string[], now: Date = new Date()): Promise<FetchResult> {
  const items: RssItem[] = []
  const errors: { feed: string; error: string }[] = []
  const feedStatuses: FeedStatus[] = []
  const seen = new Set<string>()

  const addItems = (feedItems: RssItem[]): void => {
    for (const item of feedItems) {
      const dedupKey = item.guid || item.link
      if (!dedupKey || seen.has(dedupKey)) continue
      seen.add(dedupKey)
      items.push(item)
    }
  }

  const cold: string[] = []
  for (const url of feeds) {
    const cached = await getFreshCachedFeed(url, now)
    if (cached) {
      feedStatuses.push({ url, ok: true, attempts: 0, itemCount: cached.length })
      addItems(cached)
    } else {
      cold.push(url)
    }
  }

  if (cold.length > 0) {
    const direct = await fetchRssFeeds(cold)
    feedStatuses.push(...direct.feedStatuses)
    errors.push(...direct.errors)
    addItems(direct.items)
  }

  return { items, errors, feedStatuses }
}

export interface GlobalIngestionResult {
  status: 'COMPLETED' | 'PARTIAL' | 'FAILED' | 'SKIPPED'
  feedsTotal: number
  feedsFailed: number
  feedsFromCache: number
}

/** RSS-level columns of a GlobalTender row, read from a feed item. */
export interface GlobalTenderRssRow {
  tenderId: string
  /** Feed the row was read from (not stored). */
  sourceFeed?: string
  familia: string | null
  title: string
  rssContent: string
  publicationDate: Date | null
}

/**
 * Complete GlobalTender rows that already exist with a NULL title. These were
 * first created by detail enrichment (objectDescription/tenderItems/detailHtml
 * populated) and never received their RSS-level columns, because the RSS upsert
 * uses createMany + skipDuplicates, which skips existing rows. Here we fill only
 * the still-NULL RSS columns (title, familia, rssContent, publicationDate) from
 * the feed, so the detail data already downloaded is never overwritten. Returns
 * how many rows were completed.
 */
export async function completeNullTitleTenders(
  rows: Map<string, GlobalTenderRssRow>
): Promise<number> {
  if (rows.size === 0) return 0

  const incomplete = await prisma.globalTender.findMany({
    where: { tenderId: { in: [...rows.keys()] }, title: null },
    select: { tenderId: true, familia: true, rssContent: true, publicationDate: true },
  })

  let completed = 0
  for (const existing of incomplete) {
    const row = rows.get(existing.tenderId)
    if (!row) continue
    const data: Prisma.GlobalTenderUpdateInput = { title: row.title }
    if (existing.familia === null && row.familia !== null) data.familia = row.familia
    if (existing.rssContent === null) data.rssContent = row.rssContent
    if (existing.publicationDate === null) data.publicationDate = row.publicationDate
    await prisma.globalTender.update({ where: { tenderId: existing.tenderId }, data })
    completed++
  }
  return completed
}

// ---------------------------------------------------------------------------
// Item enrichment: every new tender inside a company's date window (CRIBA2.1)
// ---------------------------------------------------------------------------

const ARCE_DETAIL_BASE = 'https://www.comprasestatales.gub.uy/consultas/detalle/id'

/** The ARCE "call view" (/mostrar-llamado/1) carries the items + article codes. */
function callViewUrl(tenderId: string): string {
  return `${ARCE_DETAIL_BASE}/${tenderId}/mostrar-llamado/1`
}

/**
 * Fetch the items of a tender from the ARCE call view. THROWS when ARCE did
 * not return the page, so the caller does not mark the tender processed and it
 * is retried next run. A page that genuinely has no items returns an empty list
 * (and the caller DOES mark it processed, so it is not retried forever).
 */
export async function fetchCallViewDetail(tenderId: string, options: { timeoutMs?: number } = {}): Promise<TenderDetail> {
  const html = await fetchArceHtml(callViewUrl(tenderId), options)
  if (html === null) throw new Error(`ARCE no devolvió el llamado ${tenderId}`)
  const items = parseTenderDetail(html).items
  const articleCodes = [
    ...new Set(items.map((item) => item.articleCode).filter((code): code is string => Boolean(code))),
  ]
  return { objectDescription: extractBuyObject(html), tenderItems: items, articleCodes }
}

/** A tender's call view with retries/backoff and a per-request timeout (throws when every attempt failed). */
export function fetchCallViewWithRetry(tenderId: string): Promise<TenderDetail> {
  return withRetry(() => fetchCallViewDetail(tenderId, { timeoutMs: ENRICH_TIMEOUT_MS }))
}

/**
 * Before the per-company cribas: download, ONCE for all companies, the items
 * of every tender of this pass published inside the widest date window of the
 * companies about to run, and store them on global_tenders (items, article
 * codes, detail object). Rows enriched before are never re-downloaded. Paced:
 * ENRICH_CONCURRENCY parallel requests, retries with backoff, a timeout per
 * request, caps per pass (the rest goes next pass, newest first). A failed
 * tender just keeps its RSS text — it never blocks the run. Never throws.
 */
export async function enrichNewTenders(
  tenderRows: Map<string, GlobalTenderRssRow>,
  windowDays: number,
  now: Date = new Date()
): Promise<EnrichStats> {
  const startedAt = Date.now()
  const stats: EnrichStats = {
    candidates: 0,
    downloaded: 0,
    withItems: 0,
    failed: 0,
    skippedClosed: 0,
    deferred: 0,
    detailPages: 0,
    detailFailed: 0,
    durationMs: 0,
  }
  if (tenderRows.size > 0) {
    const existing = await prisma.globalTender.findMany({
      where: { tenderId: { in: [...tenderRows.keys()] } },
      select: { tenderId: true, detailFetchedAt: true, tenderItems: true },
    })
    const enriched = new Set(existing.filter((r) => r.detailFetchedAt !== null || r.tenderItems !== null).map((r) => r.tenderId))
    const windowStart = new Date(now.getTime() - windowDays * 24 * 60 * 60 * 1000)
    const { selected, skippedClosed } = selectForEnrichment(tenderRows.values(), enriched, windowStart, now, parseClosingFromText)
    stats.skippedClosed = skippedClosed
    stats.candidates = selected.length
    const batch = selected.slice(0, ENRICH_MAX_PER_PASS)

    let consecutiveFailures = 0
    const started = await forEachConcurrent(
      batch,
      ENRICH_CONCURRENCY,
      async (row) => {
        try {
          const detail = await fetchCallViewWithRetry(row.tenderId)
          const data: Prisma.GlobalTenderUpdateInput = {
            tenderItems: detail.tenderItems as unknown as Prisma.InputJsonValue,
            articleCodes: detail.articleCodes,
            detailFetchedAt: now,
          }
          // Never clobber an object description already stored by enrichment.
          if (detail.objectDescription !== null) data.objectDescription = detail.objectDescription
          await prisma.globalTender.update({ where: { tenderId: row.tenderId }, data })
          stats.downloaded++
          if (detail.tenderItems.length > 0) stats.withItems++
          consecutiveFailures = 0
        } catch (error) {
          stats.failed++
          consecutiveFailures++
          const message = error instanceof Error ? error.message : String(error)
          console.warn(`[CRIBAL][ENRICH] fallo ${row.tenderId}: ${message}`)
        }
      },
      () => Date.now() - startedAt >= ENRICH_BUDGET_MS || consecutiveFailures >= ENRICH_MAX_CONSECUTIVE_FAILURES
    )
    stats.deferred = selected.length - started

    // CRIBA2.3: the detail page of every open call in the window, fresh (24h),
    // cached in global_tenders.detailHtml — the closed-call check right after
    // the date filter reads the award state and closing date from it, and the
    // pre-AI check then hits the cache. Calls already known to be awarded, or
    // with a fresh copy, are skipped.
    const known = await prisma.globalTender.findMany({
      where: { tenderId: { in: [...tenderRows.keys()] } },
      select: { tenderId: true, awardStatus: true, htmlFetchedAt: true },
    })
    const upToDate = new Set(
      known.filter((r) => r.awardStatus !== null || isFresh(r.htmlFetchedAt, now, DETAIL_FRESH_TTL_MS)).map((r) => r.tenderId)
    )
    const pages = selectForEnrichment(tenderRows.values(), upToDate, windowStart, now, parseClosingFromText).selected.slice(
      0,
      ENRICH_MAX_PER_PASS
    )
    consecutiveFailures = 0
    await forEachConcurrent(
      pages,
      ENRICH_CONCURRENCY,
      async (row) => {
        try {
          await withRetry(async () => {
            const read = await readDetailHtml(row.tenderId, `${ARCE_DETAIL_BASE}/${row.tenderId}`, now, { timeoutMs: ENRICH_TIMEOUT_MS })
            if (read.source !== 'network' && read.source !== 'cache') throw new Error(read.error ?? 'sin respuesta')
          })
          stats.detailPages++
          consecutiveFailures = 0
        } catch (error) {
          stats.detailFailed++
          consecutiveFailures++
          const message = error instanceof Error ? error.message : String(error)
          console.warn(`[CRIBAL][ENRICH] ficha ${row.tenderId}: ${message}`)
        }
      },
      () => Date.now() - startedAt >= ENRICH_BUDGET_MS || consecutiveFailures >= ENRICH_MAX_CONSECUTIVE_FAILURES
    )
  }
  stats.durationMs = Date.now() - startedAt
  console.log(enrichLogLine(stats))
  return stats
}

/**
 * CRIBA2.3: the closing facts of these calls from global_tenders (award
 * status, cached detail page), for the closed-call check right after the date
 * filter. Read in chunks and digested on the spot, so the pages are never all
 * in memory. A call with nothing stored has no entry (it is not dropped).
 */
export async function loadClosingFacts(tenders: { tenderId: string }[], now: Date = new Date()): Promise<Map<string, ClosingFacts>> {
  const result = new Map<string, ClosingFacts>()
  const ids = [...new Set(tenders.map((t) => t.tenderId).filter(Boolean))]
  for (let start = 0; start < ids.length; start += CLOSING_FACTS_CHUNK) {
    const rows = await prisma.globalTender.findMany({
      where: { tenderId: { in: ids.slice(start, start + CLOSING_FACTS_CHUNK) } },
      select: { tenderId: true, awardStatus: true, detailHtml: true, htmlFetchedAt: true },
    })
    for (const row of rows) {
      if (row.awardStatus === null && row.detailHtml === null) continue
      result.set(row.tenderId, closingFacts(row, now))
    }
  }
  return result
}

const CLOSING_FACTS_CHUNK = 50

/**
 * Load the detail items the item enrichment stored on global_tenders, but ONLY for the
 * tenders whose RSS text is generic and that actually have items/codes. Keyed by
 * tenderId. Non-generic tenders are omitted so the keyword filter's behavior is
 * unchanged for them.
 */
export async function loadGenericTenderItems(
  tenders: { tenderId: string; title: string; description: string }[]
): Promise<Map<string, TenderItemsForMatch>> {
  const result = new Map<string, TenderItemsForMatch>()
  const generic = tenders.filter((t) => t.tenderId && isGenericText(t.title, t.description))
  if (generic.length === 0) return result

  const rows = await prisma.globalTender.findMany({
    where: { tenderId: { in: [...new Set(generic.map((t) => t.tenderId))] } },
    select: { tenderId: true, tenderItems: true, articleCodes: true },
  })
  const byId = new Map(rows.map((r) => [r.tenderId, r]))

  for (const tender of generic) {
    const row = byId.get(tender.tenderId)
    if (!row) continue
    const items = (row.tenderItems as unknown as TenderItem[] | null) ?? []
    if (items.length === 0 && row.articleCodes.length === 0) continue
    result.set(tender.tenderId, {
      itemNames: items.map((item) => item.name).filter(Boolean),
      articleCodes: row.articleCodes,
    })
  }
  return result
}

/**
 * CRIBA2: what the shared ingestion stored for EVERY tender of the run (not only
 * generic ones) — item names, article codes and the detail object — for the
 * keyword and exclusion match text. A tender not yet in global_tenders, or
 * without detail, has no entry (it is matched on its RSS text). One query.
 */
export async function loadTenderMatchData(
  tenders: { tenderId: string }[]
): Promise<Map<string, TenderMatchData>> {
  const result = new Map<string, TenderMatchData>()
  const ids = [...new Set(tenders.map((t) => t.tenderId).filter(Boolean))]
  if (ids.length === 0) return result
  const rows = await prisma.globalTender.findMany({
    where: { tenderId: { in: ids } },
    select: { tenderId: true, tenderItems: true, articleCodes: true, objectDescription: true },
  })
  for (const row of rows) {
    const items = (row.tenderItems as unknown as TenderItem[] | null) ?? []
    const itemNames = items.map((item) => item.name).filter(Boolean)
    if (itemNames.length === 0 && row.articleCodes.length === 0 && !row.objectDescription) continue
    result.set(row.tenderId, { itemNames, articleCodes: row.articleCodes, objectDescription: row.objectDescription })
  }
  return result
}

/**
 * The single global ingestion pass: under an advisory lock, fetch every unique
 * feed URL once (conditional, sequential, rate-limited) and refresh the cache.
 * If another pass holds the lock, returns SKIPPED. On a total ARCE outage the
 * status is FAILED but the caller still proceeds — each company reads whatever
 * is in the cache.
 */
export async function runGlobalIngestion(
  feedUrls: string[],
  now: Date = new Date(),
  // Item enrichment (CRIBA2.1): the companies' own feeds and their widest date window.
  options: { enrich?: { feeds: string[]; windowDays: number } } = {}
): Promise<GlobalIngestionResult> {
  const unique = [...new Set(feedUrls.filter(Boolean))]

  const acquired = await tryAcquireLock()
  if (!acquired) {
    console.log('[CRIBAL][INGEST] Otra ingesta global está corriendo — se omite')
    return { status: 'SKIPPED', feedsTotal: unique.length, feedsFailed: 0, feedsFromCache: 0 }
  }

  const run = await prisma.globalIngestionRun.create({
    data: { status: 'RUNNING', feedsTotal: unique.length },
  })
  const errors: { feed: string; error: string }[] = []
  let failed = 0
  let fromCache = 0
  let downloaded = 0

  const familiaOf = (url: string): string | null => url.match(/\/familia\/(\d+)/)?.[1] ?? null

  // RSS-level tender rows to share across companies (deduped by tenderId, first
  // feed wins). Detail enrichment fills the rest of each row later.
  const tenderRows = new Map<string, GlobalTenderRssRow>()

  try {
    for (let i = 0; i < unique.length; i++) {
      const url = unique[i]
      const outcome = await fetchFeedConditional(url, now)
      if (!outcome.ok) {
        failed++
        errors.push({ feed: url, error: outcome.error ?? 'desconocido' })
      }
      if (outcome.fromCache) fromCache++
      else if (outcome.ok) downloaded++

      const familia = familiaOf(url)
      for (const item of outcome.items) {
        const tender = normalize(item)
        if (!tender.tenderId || tenderRows.has(tender.tenderId)) continue
        tenderRows.set(tender.tenderId, {
          tenderId: tender.tenderId,
          sourceFeed: url,
          familia,
          title: tender.title, // cleaned (entities, trailing "Publicado: …")
          rssContent: item.content,
          publicationDate: tender.publicationDate,
        })
      }

      // Concurrency 1 + rate limit: wait between requests, not after the last.
      if (i < unique.length - 1) await delay(INTER_REQUEST_DELAY_MS)
    }

    // Persist the new RSS-level tender rows into the shared store. createMany
    // with skipDuplicates inserts only tenders not seen before and tells us how
    // many were new; the rest were reused from earlier reads.
    let newTenders = 0
    if (tenderRows.size > 0) {
      const created = await prisma.globalTender.createMany({
        data: [...tenderRows.values()].map(({ sourceFeed: _feed, ...row }) => row),
        skipDuplicates: true,
      })
      newTenders = created.count
    }
    const reusedTenders = tenderRows.size - newTenders

    // Rows that already existed but were created by detail enrichment keep NULL
    // RSS-level columns (title/familia/rssContent/publicationDate): createMany
    // with skipDuplicates skips them, so they are not among `newTenders`. Fill
    // those columns now from the feed, without touching the detail data.
    const completed = await completeNullTitleTenders(tenderRows)

    // Items of every new tender inside the companies' date window, once for
    // all companies, before any criba (CRIBA2.1). Best-effort — never affects
    // the ingestion status. Only the tenders of the companies' own feeds (not
    // the failure feeds).
    if (options.enrich) {
      try {
        const feeds = new Set(options.enrich.feeds)
        const enrichRows = new Map([...tenderRows].filter(([, row]) => row.sourceFeed !== undefined && feeds.has(row.sourceFeed)))
        await enrichNewTenders(enrichRows, options.enrich.windowDays, now)
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        console.warn(`[CRIBAL][ENRICH] enriquecimiento abortado: ${message}`)
      }
    }

    const familyNumbers = [
      ...new Set(unique.map(familiaOf).filter((f): f is string => f !== null)),
    ]
    console.log(
      `[CRIBAL][INGEST] familias=[${familyNumbers.join(', ')}] feeds_descargados=${downloaded} feeds_cache=${fromCache} licitaciones_nuevas=${newTenders} reutilizadas=${reusedTenders} completadas=${completed}`
    )

    const allFailed = unique.length > 0 && failed === unique.length
    const status = allFailed ? 'FAILED' : failed > 0 ? 'PARTIAL' : 'COMPLETED'
    await prisma.globalIngestionRun.update({
      where: { id: run.id },
      data: {
        tendersEnriched: newTenders,
        status,
        finishedAt: new Date(),
        feedsFailed: failed,
        feedsFromCache: fromCache,
        errors: errors as unknown as Prisma.InputJsonValue,
      },
    })
    return { status, feedsTotal: unique.length, feedsFailed: failed, feedsFromCache: fromCache }
  } finally {
    await releaseLock()
  }
}

// ---------------------------------------------------------------------------
// Tender detail (parsed) — shared across companies by ARCE tenderId
// ---------------------------------------------------------------------------

export interface TenderDetail {
  objectDescription: string | null
  tenderItems: TenderItem[]
  articleCodes: string[]
}

/**
 * Parsed tender detail for `tenderId`, reused from GlobalTender when fresh, else
 * produced by `fetchDetail` (the ARCE scrape) and stored. The fetcher is
 * injected to keep this module free of scraper-specific imports and cycles.
 */
export async function getOrFetchTenderDetail(
  tenderId: string,
  fetchDetail: (tenderId: string) => Promise<TenderDetail>,
  now: Date = new Date()
): Promise<TenderDetail> {
  const existing = await prisma.globalTender.findUnique({ where: { tenderId } })
  // Items stored before MKT1 lack characteristics/currency: re-scrape them once.
  const oldShape =
    Array.isArray(existing?.tenderItems) &&
    existing.tenderItems.some((item) => typeof item === 'object' && item !== null && !('characteristics' in item))
  const hasParsed =
    existing != null && !oldShape && (existing.objectDescription !== null || existing.tenderItems !== null)
  if (existing && hasParsed && isFresh(existing.detailFetchedAt, now, DETAIL_FRESH_TTL_MS)) {
    return {
      objectDescription: existing.objectDescription,
      tenderItems: (existing.tenderItems as unknown as TenderItem[] | null) ?? [],
      articleCodes: existing.articleCodes,
    }
  }

  const detail = await fetchDetail(tenderId)
  await prisma.globalTender.upsert({
    where: { tenderId },
    create: {
      tenderId,
      objectDescription: detail.objectDescription,
      tenderItems: detail.tenderItems as unknown as Prisma.InputJsonValue,
      articleCodes: detail.articleCodes,
      detailFetchedAt: now,
    },
    update: {
      objectDescription: detail.objectDescription,
      tenderItems: detail.tenderItems as unknown as Prisma.InputJsonValue,
      articleCodes: detail.articleCodes,
      detailFetchedAt: now,
    },
  })
  return detail
}

// ---------------------------------------------------------------------------
// Raw detail HTML — shared across companies (used by opportunity enrichment)
// ---------------------------------------------------------------------------

/**
 * The raw ARCE detail-page HTML for `tenderId`, cached in GlobalTender so the
 * page is downloaded once per day regardless of how many companies enrich the
 * same tender. Parsing stays at the call site (it is cheap and may be
 * company-specific). Returns null when ARCE did not return the page and nothing
 * is cached.
 */
export async function getOrFetchDetailHtml(
  tenderId: string,
  detailUrl: string,
  now: Date = new Date(),
  // A copy fetched before this instant is stale even within the day (e.g. the
  // RSS just published the call's adjudication).
  options: { freshAfter?: Date | null } = {}
): Promise<string | null> {
  return (await readDetailHtml(tenderId, detailUrl, now, options)).html
}

/**
 * Where a detail page came from: the day's cache, the network, or — when the
 * network failed — an older cached copy ("stale"), with the failure's cause.
 */
export interface DetailRead {
  html: string | null
  source: 'cache' | 'network' | 'stale' | 'none'
  /** When the returned copy was fetched (cache / stale). */
  cachedAt: Date | null
  /** Why the network read failed (stale / none). */
  error: string | null
}

/** getOrFetchDetailHtml with its provenance (the follow-up's --debug and error handling). */
export async function readDetailHtml(
  tenderId: string,
  detailUrl: string,
  now: Date = new Date(),
  options: { freshAfter?: Date | null; timeoutMs?: number } = {}
): Promise<DetailRead> {
  const existing = await prisma.globalTender.findUnique({
    where: { tenderId },
    select: { detailHtml: true, htmlFetchedAt: true },
  })
  const predatesSignal =
    options.freshAfter != null &&
    (existing?.htmlFetchedAt == null || existing.htmlFetchedAt.getTime() < options.freshAfter.getTime())
  if (existing?.detailHtml && !predatesSignal && isFresh(existing.htmlFetchedAt, now, DETAIL_FRESH_TTL_MS)) {
    return { html: existing.detailHtml, source: 'cache', cachedAt: existing.htmlFetchedAt, error: null }
  }

  const read = await fetchArceRead(detailUrl, { timeoutMs: options.timeoutMs })
  if (read.html === null) {
    // Fall back to a stale cached copy if we have one (callers that must not
    // act on old data check `source`).
    return existing?.detailHtml
      ? { html: existing.detailHtml, source: 'stale', cachedAt: existing.htmlFetchedAt, error: read.error }
      : { html: null, source: 'none', cachedAt: null, error: read.error }
  }

  await prisma.globalTender.upsert({
    where: { tenderId },
    create: { tenderId, detailHtml: read.html, htmlFetchedAt: now },
    update: { detailHtml: read.html, htmlFetchedAt: now },
  })
  return { html: read.html, source: 'network', cachedAt: null, error: null }
}

// ---------------------------------------------------------------------------
// AI analysis cache (company-independent work only)
// ---------------------------------------------------------------------------

/**
 * Read-through cache for AI work. The same input is only sent to the model
 * once. Kinds in COMPANY_INDEPENDENT_AI_KINDS are shared across companies;
 * any other kind REQUIRES `options.companyId` (it becomes part of the key) and
 * throws without it, so a company-shaped result can never leak to another
 * company through the shared cache.
 */
export async function cachedAiAnalysis<T>(
  kind: string,
  input: string,
  compute: () => Promise<T>,
  options: { companyId?: string } = {}
): Promise<T> {
  const key = aiCacheKey(kind, input, options.companyId)
  const hit = await prisma.aiAnalysisCache.findUnique({ where: { contentHash: key } })
  if (hit) return hit.resultJson as T
  const result = await compute()
  await prisma.aiAnalysisCache.upsert({
    where: { contentHash: key },
    create: { contentHash: key, kind, resultJson: result as unknown as Prisma.InputJsonValue },
    update: { resultJson: result as unknown as Prisma.InputJsonValue },
  })
  return result
}
