// CRIBA2.1 Part 2: every NEW tender that passes the date filter of at least
// one company gets its items (ARCE "call view") on global_tenders BEFORE the
// per-company cribas, once per tender (never per company). Before this only
// generic-text tenders were enriched (capped at 60 per run), so ~72% of the
// tenders reached the keyword filter without items. Pure helpers here; the
// DB-backed pass lives in global-ingestion.ts.

/** Parallel ARCE requests during the pass. */
export const ENRICH_CONCURRENCY = 4
/** Attempts per tender (1 + retries), with exponential backoff between them. */
export const ENRICH_ATTEMPTS = 3
export const ENRICH_BACKOFF_MS = 1_000
/** Per request. */
export const ENRICH_TIMEOUT_MS = 20_000
/**
 * Safety caps for one pass (a normal day is ~80–100 new tenders, about a
 * minute at concurrency 4). They only bite on a backlog — the first pass after
 * a deploy or a company's 45-day first run — and the rest is taken by the next
 * pass, newest first.
 */
export const ENRICH_MAX_PER_PASS = 600
export const ENRICH_BUDGET_MS = 8 * 60 * 1000
/** Stop the pass after this many tenders failed in a row (ARCE likely down). */
export const ENRICH_MAX_CONSECUTIVE_FAILURES = 12

export interface EnrichCandidateRow {
  tenderId: string
  title: string
  rssContent: string
  publicationDate: Date | null
}

/**
 * The rows to enrich, newest first: published inside the widest date window
 * of the companies about to run (a missing date counts as inside, like
 * filterByDate), not enriched before, and not already closed per their RSS
 * text. Pure.
 */
export function selectForEnrichment<T extends EnrichCandidateRow>(
  rows: Iterable<T>,
  alreadyEnriched: ReadonlySet<string>,
  windowStart: Date,
  now: Date,
  closingOf: (text: string) => Date | null
): { selected: T[]; skippedClosed: number } {
  const selected: T[] = []
  let skippedClosed = 0
  for (const row of rows) {
    if (alreadyEnriched.has(row.tenderId)) continue
    if (row.publicationDate !== null && row.publicationDate.getTime() < windowStart.getTime()) continue
    const closing = closingOf(`${row.title} ${row.rssContent}`)
    if (closing && closing.getTime() < now.getTime()) {
      skippedClosed++
      continue
    }
    selected.push(row)
  }
  selected.sort((a, b) => (b.publicationDate?.getTime() ?? Number.MAX_SAFE_INTEGER) - (a.publicationDate?.getTime() ?? Number.MAX_SAFE_INTEGER))
  return { selected, skippedClosed }
}

export const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * fn with up to `attempts` tries and exponential backoff (base, 3×base, …).
 * Rethrows the last error.
 */
export async function withRetry<T>(
  fn: () => Promise<T>,
  attempts = ENRICH_ATTEMPTS,
  baseMs = ENRICH_BACKOFF_MS,
  wait: (ms: number) => Promise<void> = sleep
): Promise<T> {
  let lastError: unknown
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      return await fn()
    } catch (error) {
      lastError = error
      if (attempt < attempts) await wait(baseMs * 3 ** (attempt - 1))
    }
  }
  throw lastError
}

/**
 * Run `worker` over the items with at most `concurrency` at a time. Each
 * worker gets the item; `shouldStop` is checked before starting each one (a
 * time budget, a run of failures). Returns how many were started.
 */
export async function forEachConcurrent<T>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T) => Promise<void>,
  shouldStop: () => boolean = () => false
): Promise<number> {
  let next = 0
  let started = 0
  const lane = async (): Promise<void> => {
    while (next < items.length && !shouldStop()) {
      const item = items[next++]
      started++
      await worker(item)
    }
  }
  await Promise.all(Array.from({ length: Math.max(1, Math.min(concurrency, items.length)) }, lane))
  return started
}

export interface EnrichStats {
  /** Tenders selected for enrichment in this pass. */
  candidates: number
  /** Downloaded and stored (with or without items). */
  downloaded: number
  withItems: number
  failed: number
  skippedClosed: number
  /** Selected but not attempted (caps / budget / failures in a row): next pass. */
  deferred: number
  /** Detail pages (award state, closing date) read for the closed-call check (CRIBA2.3). */
  detailPages: number
  detailFailed: number
  durationMs: number
}

/** "[CRIBAL][ENRICH] nuevos=83 con_items=80 fallidos=1 duración=52s …". Pure. */
export function enrichLogLine(stats: EnrichStats): string {
  return `[CRIBAL][ENRICH] nuevos=${stats.candidates} con_items=${stats.withItems} fallidos=${stats.failed} duración=${Math.round(stats.durationMs / 1000)}s (bajados=${stats.downloaded} omitidos_cerrados=${stats.skippedClosed} pendientes=${stats.deferred} fichas=${stats.detailPages} fichas_fallidas=${stats.detailFailed})`
}
