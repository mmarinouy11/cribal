import { prisma } from '@/lib/db/prisma'
import { runUnscoped } from '@/lib/db/unscoped'
import { getOrFetchDetailHtml } from '@/lib/pipeline/global-ingestion'
import { montevideoStartOfTodayInstant } from '@/lib/dates'
import { OPEN_STATUSES } from '@/lib/opportunities/active'
import { arceTenderId } from '@/lib/opportunities/closing-evidence'
import { extractDocumentLinks } from './documents'
import { generateTenderConditions, generationCostUsd, NO_TOKENS, tokensText } from './generate'
import { usdText } from '@/lib/ai/pricing'
import { SCHEMA_VERSION } from './schema'
import { readStoredConditions } from './view'

// The global queue of tender-condition extractions. The database is the queue
// (tender_conditions rows in PENDING, and FAILED ones that may be retried), so
// a restart loses nothing; in memory there is only the high-priority list (a
// ficha opened without conditions) and the worker. Concurrency 2, up to 3
// attempts with exponential backoff, and a daily cap for the automatic work
// (CONDITIONS_DAILY_CAP, default 80). Nothing here may break the criba or the
// e-mail: every entry point catches its errors.

export const CONCURRENCY = 2
export { MAX_ATTEMPTS } from './limits'
import { MAX_ATTEMPTS } from './limits'
export const DEFAULT_DAILY_CAP = 80
const BASE_BACKOFF_MS = 10 * 60 * 1000
const DETAIL_BASE = 'https://www.comprasestatales.gub.uy/consultas/detalle/id'

/** CONDITIONS_DAILY_CAP (a positive integer), else 80. */
export function dailyCap(env: string | undefined = process.env.CONDITIONS_DAILY_CAP): number {
  const n = Number(env)
  return Number.isInteger(n) && n > 0 ? n : DEFAULT_DAILY_CAP
}

/** Wait before retry number `attempts` (10 min, 20 min, 40 min…). */
export function retryDelayMs(attempts: number): number {
  return BASE_BACKOFF_MS * 2 ** Math.max(0, attempts - 1)
}

export interface QueueRow {
  globalTenderId: string
  status: string
  attempts: number
  updatedAt: Date
  createdAt: Date
}

/** Whether a row is due now: PENDING, or FAILED with attempts left and its backoff elapsed. */
export function isDue(row: QueueRow, now: Date): boolean {
  if (row.status === 'PENDING') return true
  if (row.status !== 'FAILED' || row.attempts >= MAX_ATTEMPTS) return false
  return now.getTime() - row.updatedAt.getTime() >= retryDelayMs(row.attempts)
}

/**
 * The next tenders to process: high priority first (always, cap aside), then
 * due rows oldest first while the daily cap allows. Pure.
 */
export function pickNext(input: {
  high: readonly string[]
  rows: readonly QueueRow[]
  running: ReadonlySet<string>
  generatedToday: number
  cap: number
  slots: number
  now: Date
}): string[] {
  const out: string[] = []
  for (const id of input.high) {
    if (out.length >= input.slots) return out
    if (!input.running.has(id) && !out.includes(id)) out.push(id)
  }
  let budget = input.cap - input.generatedToday
  const due = input.rows
    .filter((r) => isDue(r, input.now) && !input.running.has(r.globalTenderId) && !out.includes(r.globalTenderId))
    .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
  for (const row of due) {
    if (out.length >= input.slots || budget <= 0) break
    out.push(row.globalTenderId)
    budget--
  }
  return out
}

/**
 * Whether a call's stored conditions are stale, from its cached detail page
 * only (no document download): another schema version, or a different list of
 * documents (a new annex / clarification). Pure.
 */
export function needsRegeneration(
  row: { status: string; schemaVersion: number; data: unknown },
  detailHtml: string | null
): boolean {
  if (row.status !== 'READY') return false
  if (row.schemaVersion !== SCHEMA_VERSION) return true
  const stored = readStoredConditions(row.data)
  if (!stored || !detailHtml) return false
  const now = extractDocumentLinks(detailHtml).map((d) => d.url)
  const before = stored.documents.map((d) => d.url)
  // Only links that appear on the page count (a pliego known from an opportunity may not be listed).
  return now.some((url) => !before.includes(url))
}

// --- worker (in-process, fire and forget) ---------------------------------------

const high: string[] = []
const forced = new Set<string>()
const running = new Set<string>()
let ticking = false

async function generatedTodayCount(now: Date): Promise<number> {
  return prisma.tenderConditions.count({
    where: { generatedAt: { gte: montevideoStartOfTodayInstant(now) }, inputTokens: { not: null } },
  })
}

/** Run the worker until nothing is due (safe to call often; one loop at a time). */
export function kickConditionsWorker(): void {
  if (ticking) return
  ticking = true
  void (async () => {
    try {
      for (;;) {
        const now = new Date()
        const slots = CONCURRENCY - running.size
        if (slots <= 0) break
        const rows = await prisma.tenderConditions.findMany({
          where: { OR: [{ status: 'PENDING' }, { status: 'FAILED', attempts: { lt: MAX_ATTEMPTS } }] },
          select: { globalTenderId: true, status: true, attempts: true, updatedAt: true, createdAt: true },
          orderBy: { createdAt: 'asc' },
          take: 200,
        })
        const next = pickNext({
          high,
          rows,
          running,
          generatedToday: await generatedTodayCount(now),
          cap: dailyCap(),
          slots,
          now,
        })
        if (next.length === 0) break
        await Promise.all(
          next.map(async (id) => {
            running.add(id)
            const at = high.indexOf(id)
            if (at >= 0) high.splice(at, 1)
            try {
              await generateTenderConditions(id, { force: forced.delete(id) })
            } catch (error) {
              const message = error instanceof Error ? error.message : String(error)
              console.error(`[CRIBAL][CONDICIONES] Error inesperado en ${id}: ${message}`)
            } finally {
              running.delete(id)
            }
          })
        )
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      console.error(`[CRIBAL][CONDICIONES] Cola detenida: ${message}`)
    } finally {
      ticking = false
    }
  })()
}

/**
 * Queue calls for extraction. READY / NO_DOCUMENTS / RUNNING rows are left as
 * they are unless `force` (regenerate); FAILED rows keep their own retry
 * schedule unless `retry` (the "Reintentar" button: attempts start over).
 * `priority: 'high'` (a ficha opened) jumps the line and the daily cap. Only
 * tenders present in global_tenders are queued. Returns how many were queued.
 */
export async function enqueueConditions(
  tenderIds: readonly string[],
  opts: { priority?: 'high' | 'normal'; force?: boolean; retry?: boolean } = {}
): Promise<number> {
  const ids = [...new Set(tenderIds)]
  if (ids.length === 0) return 0
  const known = new Set(
    (await prisma.globalTender.findMany({ where: { tenderId: { in: ids } }, select: { tenderId: true } })).map(
      (t) => t.tenderId
    )
  )
  const existing = new Map(
    (
      await prisma.tenderConditions.findMany({
        where: { globalTenderId: { in: ids } },
        select: { globalTenderId: true, status: true, attempts: true },
      })
    ).map((r) => [r.globalTenderId, r])
  )
  let queued = 0
  for (const id of ids) {
    if (!known.has(id)) continue
    const row = existing.get(id)
    const action = enqueueAction(row ?? null, opts)
    if (action === 'skip') continue
    if (action === 'create') {
      await prisma.tenderConditions.create({ data: { globalTenderId: id, status: 'PENDING', schemaVersion: SCHEMA_VERSION } })
    } else if (action === 'reset') {
      await prisma.tenderConditions.update({ where: { globalTenderId: id }, data: { status: 'PENDING', attempts: 0, error: null } })
    }
    if (opts.force) forced.add(id)
    if (opts.priority === 'high' && !high.includes(id)) high.push(id)
    queued++
  }
  if (queued > 0) kickConditionsWorker()
  return queued
}

/** What enqueueing does to a call's row. Pure. */
export function enqueueAction(
  row: { status: string; attempts: number } | null,
  opts: { priority?: 'high' | 'normal'; force?: boolean; retry?: boolean }
): 'create' | 'reset' | 'keep' | 'skip' {
  if (!row) return 'create'
  switch (row.status) {
    case 'RUNNING':
      return 'skip'
    case 'PENDING':
      return opts.priority === 'high' || opts.force ? 'keep' : 'skip'
    case 'FAILED':
      if (opts.force || opts.retry) return 'reset'
      // Opening the ficha moves a retry forward, but never past the attempt limit.
      return opts.priority === 'high' && row.attempts < MAX_ATTEMPTS ? 'keep' : 'skip'
    default: // READY, NO_DOCUMENTS
      return opts.force ? 'reset' : 'skip'
  }
}

/** After a company's criba: queue the calls of its NEW opportunities. Never throws. */
export async function enqueueConditionsForNewOpportunities(
  opportunities: readonly { externalId: string | null; opportunityId: string }[]
): Promise<void> {
  try {
    const n = await enqueueConditions(opportunities.map(arceTenderId))
    if (n > 0) console.log(`[CRIBAL][CONDICIONES] ${n} llamado(s) en cola tras la criba`)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    console.error(`[CRIBAL][CONDICIONES] No se pudo encolar tras la criba: ${message}`)
  }
}

/**
 * Daily job: for the calls of OPEN opportunities with READY conditions, refresh
 * the document list from the cached detail page (one ARCE page a day at most)
 * and regenerate when it changed or the schema version did; then log the day's
 * summary (generations, tokens, failures). Never throws.
 */
export async function runDailyConditionsJob(now: Date = new Date()): Promise<void> {
  try {
    const open = await runUnscoped('daily refresh of the shared tender conditions', () =>
      prisma.opportunity.findMany({
        where: { status: { in: OPEN_STATUSES } },
        select: { externalId: true, opportunityId: true },
      })
    )
    const ids = [...new Set(open.map(arceTenderId))]
    const rows = await prisma.tenderConditions.findMany({
      where: { globalTenderId: { in: ids }, status: 'READY' },
      select: { globalTenderId: true, status: true, schemaVersion: true, data: true },
    })
    const stale: string[] = []
    for (const row of rows) {
      const html = await getOrFetchDetailHtml(row.globalTenderId, `${DETAIL_BASE}/${row.globalTenderId}`, now)
      if (needsRegeneration(row, html)) stale.push(row.globalTenderId)
    }
    if (stale.length > 0) {
      console.log(`[CRIBAL][CONDICIONES] Documentos nuevos en ${stale.length} llamado(s): ${stale.join(', ')}`)
      await enqueueConditions(stale, { force: true })
    }
    kickConditionsWorker()

    const since = new Date(now.getTime() - 24 * 60 * 60 * 1000)
    const [generated, failed] = await Promise.all([
      prisma.tenderConditions.findMany({
        where: { generatedAt: { gte: since }, inputTokens: { not: null } },
        select: { inputTokens: true, outputTokens: true, data: true },
      }),
      prisma.tenderConditions.count({ where: { status: 'FAILED', updatedAt: { gte: since } } }),
    ])
    console.log(`[CRIBAL][CONDICIONES] Resumen 24 h: ${dailySummaryText(generated, failed)}`)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    console.error(`[CRIBAL][CONDICIONES] Error en el job diario: ${message}`)
  }
}

/**
 * The day's line: generations, tokens (with the cache split when known) and
 * the estimated cost in USD of the versions generated. Pure.
 */
export function dailySummaryText(
  rows: readonly { inputTokens: number | null; outputTokens: number | null; data: unknown }[],
  failed: number
): string {
  const usage = { ...NO_TOKENS }
  let usd = 0
  let priced = 0
  for (const row of rows) {
    const cost = readStoredConditions(row.data)?.cost
    if (cost) {
      priced++
      usd += cost.usd
      usage.inputTokens += cost.inputTokens
      usage.outputTokens += cost.outputTokens
      usage.cacheWriteTokens += cost.cacheWriteTokens
      usage.cacheReadTokens += cost.cacheReadTokens
    } else {
      // Rows generated before the cost was stored: their totals, priced as if uncached.
      const u = { ...NO_TOKENS, inputTokens: row.inputTokens ?? 0, outputTokens: row.outputTokens ?? 0 }
      usage.inputTokens += u.inputTokens
      usage.outputTokens += u.outputTokens
      usd += generationCostUsd(u)
    }
  }
  const unpriced = rows.length - priced
  return `${rows.length} generadas, ${tokensText(usage).replace(/ ≈ USD [\d.,]+$/, '')}, ≈ ${usdText(usd)}${
    unpriced ? ` (${unpriced} sin desglose de caché, estimadas a precio completo)` : ''
  }, ${failed} fallidas`
}

/**
 * A ficha was opened: when its call has no READY conditions yet, move it to
 * the front of the queue (fire and forget). Never throws.
 */
export function prioritizeConditionsOnOpen(tenderId: string): void {
  enqueueConditions([tenderId], { priority: 'high' }).catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error)
    console.error(`[CRIBAL][CONDICIONES] No se pudo priorizar ${tenderId}: ${message}`)
  })
}
