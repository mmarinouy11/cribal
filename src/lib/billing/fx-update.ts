// PAG1.2: before each charge, the peso amount of a card subscription is
// recalculated with the current BCU rate. Daily job (06:00 Montevideo): for
// each authorized subscription charged in pesos whose next charge (read from
// Mercado Pago, next_payment_date) falls within the window, the USD price
// (Socio: with its current client count) × the rate becomes the new
// auto_recurring.transaction_amount when it differs. Without a usable rate
// nothing is touched and the admin is alerted; a rejected PUT is logged in
// full, alerted, and retried by the next run (the stored amount is unchanged).

import type { BillingCycle, PlanCode } from '@prisma/client'
import { prisma } from '@/lib/db/prisma'
import { runUnscoped } from '@/lib/db/unscoped'
import { sendAdminMailOnce } from '@/lib/email/admin-alert'
import { montevideoDay } from '@/lib/email/send-log'
import { alertNoRate, getCurrentRate, type CurrentRate } from '@/lib/fx/rates'
import { billingConfig, type BillingConfig } from './config'
import { chargeAmount, quotePrice, round2, type BillingPlan, type FxUsed } from './catalog'
import { mpClient, MpApiError, type MpClient } from './mp-client'

const TAG = '[CRIBAL][BILLING][FX]'
export const DEFAULT_FX_UPDATE_WINDOW_HOURS = 48

export function fxUpdateWindowHours(env: Record<string, string | undefined> = process.env): number {
  const n = Number(env.BILLING_FX_UPDATE_WINDOW_HOURS)
  return Number.isFinite(n) && n > 0 ? n : DEFAULT_FX_UPDATE_WINDOW_HOURS
}

/** A subscription the job looks at. */
export interface FxUpdateTarget {
  id: string
  organizationId: string
  providerSubscriptionId: string
  plan: PlanCode
  period: BillingCycle
  currency: string
  /** The current charge (pesos). */
  amount: number
  /** The USD price per charge, VAT included (null: rows from before PAG1.2). */
  amountUsd: number | null
  /** SOCIO: the organization's client companies now. */
  clientsNow: number
}

export interface FxUpdateSave {
  amount: number
  amountUsd: number
  clients: number | null
  lastFxRate: number
  lastFxDate: Date
  lastAmountUpdateAt: Date
}

export interface FxUpdateDeps {
  now: Date
  windowHours: number
  config: BillingConfig
  mp: MpClient
  currentRate: () => Promise<CurrentRate>
  /** Called when there is no usable rate (the default mails the admin once a day). */
  alertNoRate: (decision: Extract<CurrentRate, { ok: false }>) => Promise<void>
  targets: () => Promise<FxUpdateTarget[]>
  save: (id: string, data: FxUpdateSave) => Promise<void>
  /** A rejected update (once per subscription and day). */
  alertFailure: (target: FxUpdateTarget, detail: string) => Promise<void>
}

export type FxUpdateDecision =
  | { action: 'skip'; reason: 'no_next_payment' | 'outside_window' | 'past' }
  | { action: 'same'; amount: number }
  | { action: 'update'; from: number; to: number }

/** Pure: whether a subscription's amount is updated in this run. */
export function fxUpdateDecision(input: {
  nextPaymentDate: string | null | undefined
  now: Date
  windowHours: number
  currentAmount: number
  newAmount: number
}): FxUpdateDecision {
  const next = input.nextPaymentDate ? Date.parse(input.nextPaymentDate) : NaN
  if (!Number.isFinite(next)) return { action: 'skip', reason: 'no_next_payment' }
  const ahead = next - input.now.getTime()
  if (ahead <= 0) return { action: 'skip', reason: 'past' }
  if (ahead > input.windowHours * 3_600_000) return { action: 'skip', reason: 'outside_window' }
  if (round2(input.currentAmount) === round2(input.newAmount)) return { action: 'same', amount: round2(input.newAmount) }
  return { action: 'update', from: round2(input.currentAmount), to: round2(input.newAmount) }
}

/**
 * The USD price per charge, VAT included: SOCIO is recomputed with its
 * current client count (extras); otherwise the price stored at sign-up (so a
 * launch price is kept), or the catalog price for rows without one.
 */
export function targetGrossUsd(target: FxUpdateTarget, config: BillingConfig): { gross: number; clients: number | null } {
  const plan = target.plan as BillingPlan
  if (plan === 'SOCIO') return { gross: quotePrice('SOCIO', target.period, config, { clients: target.clientsNow }).gross, clients: target.clientsNow }
  if (target.amountUsd !== null) return { gross: target.amountUsd, clients: null }
  return { gross: quotePrice(plan, target.period, config, { clients: 0 }).gross, clients: null }
}

export interface FxUpdateResult {
  rate: FxUsed | null
  checked: number
  updated: number
  unchanged: number
  skipped: number
  failed: number
}

function errorDetail(error: unknown): string {
  if (error instanceof MpApiError) return `${error.status} ${JSON.stringify(error.body)}`
  return error instanceof Error ? error.message : String(error)
}

export async function runFxAmountUpdate(deps: FxUpdateDeps): Promise<FxUpdateResult> {
  const result: FxUpdateResult = { rate: null, checked: 0, updated: 0, unchanged: 0, skipped: 0, failed: 0 }
  const targets = (await deps.targets()).filter((t) => t.currency !== 'USD')
  if (targets.length === 0) return result
  const current = await deps.currentRate()
  if (!current.ok) {
    console.error(`${TAG} sin cotización vigente (${current.reason}): no se actualiza ningún monto`)
    await deps.alertNoRate(current)
    result.skipped = targets.length
    return result
  }
  const fx: FxUsed = { rate: current.rate.rate, date: current.rate.date }
  result.rate = fx

  for (const target of targets) {
    result.checked++
    try {
      const preapproval = await deps.mp.getPreapproval(target.providerSubscriptionId)
      if (preapproval.status !== 'authorized') {
        result.skipped++
        continue
      }
      const { gross, clients } = targetGrossUsd(target, deps.config)
      const charge = chargeAmount(gross, target.currency === 'UYU' ? 'UYU' : deps.config.currency, fx)
      const mpAmount = preapproval.auto_recurring?.transaction_amount
      const decision = fxUpdateDecision({
        nextPaymentDate: preapproval.next_payment_date,
        now: deps.now,
        windowHours: deps.windowHours,
        currentAmount: typeof mpAmount === 'number' ? mpAmount : target.amount,
        newAmount: charge.amount,
      })
      if (decision.action === 'skip') {
        result.skipped++
        continue
      }
      if (decision.action === 'update') {
        await deps.mp.updatePreapproval(target.providerSubscriptionId, {
          auto_recurring: { transaction_amount: charge.amount, currency_id: charge.currency },
        })
        result.updated++
        console.log(
          `${TAG} sub=${target.id} ${decision.from} → ${charge.amount} ${charge.currency} (USD ${gross} × ${fx.rate} del ${fx.date}; cobro ${preapproval.next_payment_date})`
        )
      } else {
        result.unchanged++
      }
      await deps.save(target.id, {
        amount: charge.amount,
        amountUsd: gross,
        clients,
        lastFxRate: fx.rate,
        lastFxDate: new Date(`${fx.date}T00:00:00Z`),
        lastAmountUpdateAt: deps.now,
      })
    } catch (error) {
      result.failed++
      const detail = errorDetail(error)
      console.error(`${TAG} No se pudo actualizar el monto sub=${target.id} preapproval=${target.providerSubscriptionId}: ${detail}`)
      await deps.alertFailure(target, detail).catch((e: unknown) => console.error(`${TAG} alerta fallida:`, e))
    }
  }
  console.log(
    `${TAG} cotización ${fx.rate} (${fx.date}): ${result.updated} actualizada(s), ${result.unchanged} sin cambio, ${result.skipped} fuera de ventana, ${result.failed} con error`
  )
  return result
}

/** Authorized subscriptions charged by Mercado Pago, with the Socio client count. */
export async function prismaFxTargets(): Promise<FxUpdateTarget[]> {
  const rows = await runUnscoped('billing fx amount job: every authorized subscription', () =>
    prisma.billingSubscription.findMany({
      where: { status: 'authorized', providerSubscriptionId: { not: null } },
      select: {
        id: true,
        organizationId: true,
        providerSubscriptionId: true,
        plan: true,
        period: true,
        currency: true,
        amount: true,
        amountUsd: true,
      },
    })
  )
  const targets: FxUpdateTarget[] = []
  for (const row of rows) {
    if (!row.providerSubscriptionId) continue
    const clientsNow = row.plan === 'SOCIO' ? await prisma.companyConfig.count({ where: { organizationId: row.organizationId } }) : 0
    targets.push({
      id: row.id,
      organizationId: row.organizationId,
      providerSubscriptionId: row.providerSubscriptionId,
      plan: row.plan,
      period: row.period,
      currency: row.currency,
      amount: Number(row.amount),
      amountUsd: row.amountUsd === null ? null : Number(row.amountUsd),
      clientsNow,
    })
  }
  return targets
}

export function defaultFxUpdateDeps(now: Date = new Date()): FxUpdateDeps {
  return {
    now,
    windowHours: fxUpdateWindowHours(),
    config: billingConfig(),
    mp: mpClient(),
    currentRate: () => getCurrentRate({ now, alert: false }),
    alertNoRate: (decision) => alertNoRate(decision, 'actualización de montos antes del cobro', now),
    targets: prismaFxTargets,
    save: async (id, data) => {
      await prisma.billingSubscription.update({ where: { id }, data })
    },
    alertFailure: async (target, detail) => {
      await sendAdminMailOnce(`fx_amount_failed:${target.id}:${montevideoDay(now)}`, 'Cribal · Mercado Pago rechazó un cambio de monto', [
        `Suscripción ${target.id} (preapproval ${target.providerSubscriptionId}, org ${target.organizationId}).`,
        `Respuesta: ${detail}`,
        'Se reintenta en la próxima corrida (06:00). Hasta entonces Mercado Pago cobra el monto anterior.',
      ])
    },
  }
}

/** The scheduled entry point. */
export async function runDailyFxAmountUpdate(): Promise<FxUpdateResult> {
  return runFxAmountUpdate(defaultFxUpdateDeps())
}
