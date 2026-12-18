// PAG1.2: daily BCU rate job (09:30 Montevideo, outside the 11:30–13:30 criba
// window): the last published business day's quote is fetched and stored
// (idempotent upsert). Three attempts with a growing wait. A failure keeps the
// last stored rate (getCurrentRate decides whether it is still usable).

import { bcuClient, seriesRate, type BcuClient } from './bcu-client'
import { fxSeries, type FxSeries } from './series'
import { getCurrentRate, prismaRateStore, type RateStore, type StoredRate } from './rates'

const TAG = '[CRIBAL][FX]'

export interface FxJobDeps {
  client: BcuClient
  store: RateStore
  series: FxSeries
  /** Waits between attempts (ms). */
  waits: number[]
  sleep: (ms: number) => Promise<void>
}

export function defaultFxDeps(): FxJobDeps {
  return {
    client: bcuClient(),
    store: prismaRateStore,
    series: fxSeries(),
    waits: [30_000, 120_000],
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  }
}

/** "YYYY-MM-DD" minus n days. */
export function minusDays(day: string, n: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10)
}

/** The series' rates between two days, as stored rows. */
export async function fetchRates(deps: Pick<FxJobDeps, 'client' | 'series'>, from: string, to: string): Promise<StoredRate[]> {
  const quotes = await deps.client.quotes(deps.series.bcuCode, from, to)
  return quotes
    .map((q) => ({ date: q.date, rate: seriesRate(q, deps.series), series: deps.series.name }))
    .filter((r) => Number.isFinite(r.rate) && r.rate > 0)
}

/** Fetch and store the last published day (a few days back, in case of gaps). Retries. */
export async function runFxJob(deps: FxJobDeps = defaultFxDeps()): Promise<{ ok: boolean; saved: StoredRate | null; error: string | null }> {
  let lastError = ''
  for (let attempt = 0; attempt <= deps.waits.length; attempt++) {
    try {
      const closing = await deps.client.lastClosingDate()
      const rates = await fetchRates(deps, minusDays(closing, 6), closing)
      if (rates.length === 0) throw new Error(`BCU sin cotización ${deps.series.name} hasta ${closing}`)
      await deps.store.save(rates)
      const newest = rates.reduce((a, b) => (a.date >= b.date ? a : b))
      console.log(`${TAG} cotización ${newest.series} ${newest.date} = ${newest.rate} (${rates.length} día(s) guardado(s))`)
      return { ok: true, saved: newest, error: null }
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error)
      console.error(`${TAG} intento ${attempt + 1} falló: ${lastError}`)
      if (attempt < deps.waits.length) await deps.sleep(deps.waits[attempt])
    }
  }
  return { ok: false, saved: null, error: lastError }
}

/** The cron entry point: the job, then an alert if the stored rate is no longer usable. */
export async function runDailyFxRates(): Promise<void> {
  const result = await runFxJob()
  if (!result.ok) {
    await getCurrentRate({ context: `job de cotizaciones: ${result.error}` })
  }
}
