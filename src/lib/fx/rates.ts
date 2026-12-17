// PAG1.2: the stored BCU rates. A daily job (job.ts) saves the last published
// business day's quote; getCurrentRate() serves the newest stored one, as
// long as it is not older than BILLING_FX_MAX_AGE_DAYS calendar days (default
// 5: long weekends and holidays). Older → no rate: callers keep the last
// amounts and the admin is alerted.

import { prisma } from '@/lib/db/prisma'
import { sendAdminMailOnce } from '@/lib/email/admin-alert'
import { montevideoDay } from '@/lib/email/send-log'
import { fxSeries, type FxSeries } from './series'

const MS_PER_DAY = 24 * 60 * 60 * 1000

export interface StoredRate {
  /** The quote day, "YYYY-MM-DD". */
  date: string
  rate: number
  series: string
}

export type CurrentRate = { ok: true; rate: StoredRate } | { ok: false; reason: 'none' | 'stale'; last: StoredRate | null }

export function fxMaxAgeDays(env: Record<string, string | undefined> = process.env): number {
  const n = Number(env.BILLING_FX_MAX_AGE_DAYS)
  return Number.isFinite(n) && n > 0 ? n : 5
}

/** Calendar days from a quote day to today's Montevideo day. */
export function rateAgeDays(date: string, now: Date): number {
  const today = Date.parse(`${montevideoDay(now)}T00:00:00Z`)
  return Math.round((today - Date.parse(`${date}T00:00:00Z`)) / MS_PER_DAY)
}

/** Pure: usable when it is at most maxAgeDays old. */
export function currentRateDecision(last: StoredRate | null, now: Date, maxAgeDays: number): CurrentRate {
  if (!last) return { ok: false, reason: 'none', last: null }
  if (rateAgeDays(last.date, now) > maxAgeDays) return { ok: false, reason: 'stale', last }
  return { ok: true, rate: last }
}

export function dayString(date: Date): string {
  return date.toISOString().slice(0, 10)
}

export interface RateStore {
  latest(series: string): Promise<StoredRate | null>
  save(rates: StoredRate[]): Promise<number>
}

export const prismaRateStore: RateStore = {
  async latest(series) {
    const row = await prisma.fxRate.findFirst({ where: { series }, orderBy: { date: 'desc' }, select: { date: true, rate: true, series: true } })
    return row ? { date: dayString(row.date), rate: Number(row.rate), series: row.series } : null
  },
  async save(rates) {
    let saved = 0
    for (const r of rates) {
      await prisma.fxRate.upsert({
        where: { date_series: { date: new Date(`${r.date}T00:00:00Z`), series: r.series } },
        create: { date: new Date(`${r.date}T00:00:00Z`), series: r.series, rate: r.rate, source: 'BCU' },
        update: { rate: r.rate, fetchedAt: new Date() },
      })
      saved++
    }
    return saved
  },
}

/** Alert the admin (once a day) that there is no usable rate. */
export async function alertNoRate(decision: Extract<CurrentRate, { ok: false }>, context: string, now: Date = new Date()): Promise<void> {
  const last = decision.last ? `${decision.last.date} (${decision.last.rate})` : 'ninguna'
  await sendAdminMailOnce(`fx_no_rate:${montevideoDay(now)}`, 'Cribal · Sin cotización BCU vigente', [
    `No hay una cotización del BCU de hace ${fxMaxAgeDays()} días o menos.`,
    `Última guardada: ${last}.`,
    `Contexto: ${context}.`,
    'Mientras tanto no se actualizan los montos en pesos (queda el último) y no se pueden crear suscripciones.',
    'Revisá el job de cotizaciones (npm run fx:check).',
  ]).catch((error: unknown) => console.error('[CRIBAL][FX] No se pudo enviar la alerta:', error))
}

/**
 * The rate to charge with now: the newest stored one if fresh enough.
 * Without one, the admin is alerted (once a day) and { ok: false } returned.
 */
export async function getCurrentRate(
  options: { now?: Date; series?: FxSeries; store?: RateStore; alert?: boolean; context?: string } = {}
): Promise<CurrentRate> {
  const now = options.now ?? new Date()
  const series = options.series ?? fxSeries()
  const decision = currentRateDecision(await (options.store ?? prismaRateStore).latest(series.name), now, fxMaxAgeDays())
  if (!decision.ok && options.alert !== false) await alertNoRate(decision, options.context ?? 'getCurrentRate', now)
  return decision
}
