// PAG1: billing operations against the database and Mercado Pago. The caller
// (a server action) has already authorized the user on the organization; the
// Mercado Pago client, the settings and the clock are injected (tests).

import type { BillingCycle } from '@prisma/client'
import { prisma } from '@/lib/db/prisma'
import { ActionError, NotFoundError } from '@/lib/authz/action-result'
import { getSiteUrl } from '@/lib/site-url'
import { MP_CARD_URL } from '@/lib/email/billing'
import { billingConfig, type BillingConfig } from './config'
import { chargeAmount, quotePrice, type ChargeAmount, type FxUsed, type PriceQuote } from './catalog'
import { getCurrentRate, type CurrentRate } from '@/lib/fx/rates'
import { checkoutUrl, mpClient, MpApiError, type MpClient } from './mp-client'
import {
  billingPlanForKind,
  externalReference,
  preapprovalInput,
  subscribeBlock,
  subscriptionStartDate,
} from './start'
import { organizationBillingSubscriptions } from './queries'

export const BILLING_TAG = '[CRIBAL][BILLING]'

export interface BillingDeps {
  mp: MpClient
  config: BillingConfig
  now: Date
  siteUrl: string
  /** PAG1.2: the BCU rate to charge with (fx/rates.ts getCurrentRate). */
  currentRate: (context: string) => Promise<CurrentRate>
}

export function defaultBillingDeps(): BillingDeps {
  return {
    mp: mpClient(),
    config: billingConfig(),
    now: new Date(),
    siteUrl: getSiteUrl(),
    currentRate: (context) => getCurrentRate({ context }),
  }
}

export const NO_RATE_MESSAGE =
  'Ahora no podemos calcular el monto en pesos (falta la cotización del BCU). Probá de nuevo más tarde.'

/** The rate to charge with, when the billing currency needs one (null: charging in USD). */
export async function chargeFx(deps: Pick<BillingDeps, 'config' | 'currentRate'>, context: string): Promise<FxUsed | null> {
  if (deps.config.currency === 'USD') return null
  const current = await deps.currentRate(context)
  if (!current.ok) throw new ActionError('FAILED', NO_RATE_MESSAGE)
  return { rate: current.rate.rate, date: current.rate.date }
}

/** The charge for a USD price with today's rate. */
export async function chargeFor(deps: Pick<BillingDeps, 'config' | 'currentRate'>, grossUsd: number, context: string): Promise<ChargeAmount> {
  return chargeAmount(grossUsd, deps.config.currency, await chargeFx(deps, context))
}

export const BILLING_DISABLED_MESSAGE = 'La suscripción con tarjeta todavía no está disponible.'
export const MP_UNAVAILABLE_MESSAGE = 'No pudimos conectar con Mercado Pago. Probá de nuevo en unos minutos.'

/** Where Mercado Pago sends the payer back. */
export function returnUrl(siteUrl: string): string {
  return `${siteUrl.replace(/\/+$/, '')}/plan?mp=return`
}

export const MISSING_TEST_PAYER_MESSAGE = 'Falta MP_TEST_PAYER_EMAIL para probar en sandbox.'

/**
 * PAG1.4: the preapproval's payer_email. Production: the Cribal user's e-mail.
 * Sandbox: the test buyer (MP_TEST_PAYER_EMAIL) — Mercado Pago rejects a real
 * payer against a test collector. The billing row keeps the user's e-mail
 * (our own notices go there).
 */
export function mpPayerEmail(config: Pick<BillingConfig, 'mpEnv' | 'testPayerEmail'>, userEmail: string): string {
  if (config.mpEnv === 'production') return userEmail
  if (!config.testPayerEmail) throw new ActionError('INVALID', MISSING_TEST_PAYER_MESSAGE)
  return config.testPayerEmail
}

function mpBodyField(body: unknown, key: 'message' | 'cause'): unknown {
  return typeof body === 'object' && body !== null ? (body as Record<string, unknown>)[key] : undefined
}

/** Mercado Pago's own message of an error answer, if any. */
export function mpErrorMessage(error: MpApiError): string | null {
  const message = mpBodyField(error.body, 'message')
  if (typeof message === 'string' && message.trim()) return message.trim()
  if (typeof error.body === 'string' && error.body.trim()) return error.body.trim().slice(0, 300)
  return null
}

/** The log line of a failure: status, message and cause (when Mercado Pago sends one). */
function errorText(error: unknown): string {
  if (error instanceof MpApiError) {
    const message = mpErrorMessage(error)
    const cause = mpBodyField(error.body, 'cause')
    const parts = [`HTTP ${error.status}`]
    if (message) parts.push(`message="${message}"`)
    if (cause !== undefined && cause !== null) parts.push(`cause=${JSON.stringify(cause)}`)
    if (!message && cause == null) parts.push(JSON.stringify(error.body))
    return parts.join(' ')
  }
  return error instanceof Error ? error.message : String(error)
}

/**
 * PAG1.4: what the payer reads when the subscription cannot be created. A 4xx
 * is Mercado Pago refusing it: its message is shown. Only a 5xx, a timeout or
 * a network error is "try again in a few minutes".
 */
export function subscribeFailureMessage(error: unknown): string {
  if (error instanceof MpApiError && error.status >= 400 && error.status < 500) {
    const message = mpErrorMessage(error)
    return message ? `Mercado Pago rechazó la suscripción: ${message}` : 'Mercado Pago rechazó la suscripción.'
  }
  return MP_UNAVAILABLE_MESSAGE
}

/** The organization's plan, its client count and the quote for a period. */
export async function quoteForOrganization(
  organizationId: string,
  period: BillingCycle,
  config: BillingConfig,
  clientsOverride?: number
): Promise<PriceQuote & { clients: number }> {
  const org = await prisma.organization.findUnique({
    where: { id: organizationId },
    select: { kind: true, _count: { select: { companies: true } } },
  })
  if (!org) throw new NotFoundError('No encontramos esa organización.')
  const plan = billingPlanForKind(org.kind)
  if (!plan) throw new ActionError('INVALID', 'Tu plan se factura por acuerdo. Escribinos para cualquier cambio.')
  const clients = clientsOverride ?? org._count.companies
  return { ...quotePrice(plan, period, config, { clients }), clients }
}

export interface StartSubscriptionInput {
  organizationId: string
  /** The company that subscribes (one of the organization's). */
  companyId: string
  period: BillingCycle
  payerEmail: string
  /** Plan change: the live subscription this one replaces at its period end. */
  replacesId?: string | null
  /** First charge, when the caller fixes it (plan change: the paid period end). */
  startDate?: Date | null
}

/**
 * Create a card subscription: a pending row first (its id goes in the
 * external reference), then the preapproval on Mercado Pago; the payer goes to
 * its checkout link. If Mercado Pago fails the row is removed.
 */
export async function startSubscription(
  deps: BillingDeps,
  input: StartSubscriptionInput
): Promise<{ id: string; checkoutUrl: string }> {
  if (!deps.config.enabled) throw new ActionError('INVALID', BILLING_DISABLED_MESSAGE)
  // Sandbox needs the test buyer: fail before touching the database or Mercado Pago.
  const payerEmail = mpPayerEmail(deps.config, input.payerEmail)
  const org = await prisma.organization.findUnique({
    where: { id: input.organizationId },
    select: {
      id: true,
      subscription: { select: { status: true, trialEndsAt: true, currentPeriodEnd: true } },
      companies: { where: { id: input.companyId }, select: { id: true } },
    },
  })
  if (!org || org.companies.length === 0) throw new NotFoundError('No encontramos esa organización.')

  const existing = await organizationBillingSubscriptions(org.id)
  const block = subscribeBlock(
    existing.filter((s) => s.id !== input.replacesId),
    deps.now
  )
  if (block?.kind === 'live') {
    throw new ActionError('INVALID', 'Ya tenés una suscripción activa. Para cambiarla usá "Cambiar de plan".')
  }
  if (block?.kind === 'pending') {
    throw new ActionError('INVALID', 'Ya tenés una suscripción esperando confirmación en Mercado Pago.')
  }

  const quote = await quoteForOrganization(org.id, input.period, deps.config)
  const charge = await chargeFor(deps, quote.gross, `alta org=${org.id}`)
  const startDate = input.startDate !== undefined ? input.startDate : subscriptionStartDate(org.subscription, deps.now)
  const row = await prisma.billingSubscription.create({
    data: {
      companyId: input.companyId,
      organizationId: org.id,
      plan: quote.plan,
      period: input.period,
      currency: charge.currency,
      amount: charge.amount,
      amountUsd: quote.gross,
      lastFxRate: charge.fx?.rate ?? null,
      lastFxDate: charge.fx ? new Date(`${charge.fx.date}T00:00:00Z`) : null,
      lastAmountUpdateAt: deps.now,
      clients: quote.plan === 'SOCIO' ? quote.clients : null,
      payerEmail: input.payerEmail,
      startDate,
      replacesId: input.replacesId ?? null,
    },
    select: { id: true },
  })
  try {
    const preapproval = await deps.mp.createPreapproval(
      preapprovalInput({
        quote,
        charge,
        payerEmail,
        reference: externalReference(input.companyId, row.id),
        startDate,
        backUrl: returnUrl(deps.siteUrl),
      })
    )
    const url = checkoutUrl(preapproval, deps.config.mpEnv)
    if (!url) throw new Error('Mercado Pago no devolvió el link de pago (init_point)')
    await prisma.billingSubscription.update({
      where: { id: row.id },
      data: { providerSubscriptionId: preapproval.id, initPoint: url, status: preapproval.status || 'pending' },
    })
    console.log(
      `${BILLING_TAG} alta org=${org.id} company=${input.companyId} sub=${row.id} preapproval=${preapproval.id} ${quote.plan}/${input.period} USD ${quote.gross} → ${charge.currency} ${charge.amount}${charge.fx ? ` (BCU ${charge.fx.date} ${charge.fx.rate})` : ''}`
    )
    return { id: row.id, checkoutUrl: url }
  } catch (error) {
    await prisma.billingSubscription.delete({ where: { id: row.id } }).catch(() => undefined)
    console.error(`${BILLING_TAG} No se pudo crear la suscripción en Mercado Pago org=${org.id}: ${errorText(error)}`)
    throw new ActionError('FAILED', subscribeFailureMessage(error))
  }
}

/**
 * Drop a checkout the payer did not finish: cancelled on Mercado Pago (best
 * effort) and marked cancelled here, so a new one can start.
 */
export async function discardPendingSubscription(
  deps: BillingDeps,
  organizationId: string,
  billingSubscriptionId: string
): Promise<void> {
  const subs = await organizationBillingSubscriptions(organizationId)
  const sub = subs.find((s) => s.id === billingSubscriptionId)
  if (!sub) throw new NotFoundError('No encontramos esa suscripción.')
  if (sub.status !== 'pending') throw new ActionError('INVALID', 'Esa suscripción ya no está pendiente.')
  if (sub.providerSubscriptionId) {
    try {
      const current = await deps.mp.getPreapproval(sub.providerSubscriptionId)
      if (current.status !== 'pending') {
        throw new ActionError('INVALID', 'Mercado Pago ya confirmó esa suscripción. Actualizá la página.')
      }
      await deps.mp.updatePreapproval(sub.providerSubscriptionId, { status: 'cancelled' })
    } catch (error) {
      if (error instanceof ActionError) throw error
      console.error(`${BILLING_TAG} No se pudo cancelar el preapproval ${sub.providerSubscriptionId}: ${errorText(error)}`)
    }
  }
  await prisma.billingSubscription.update({
    where: { id: sub.id },
    data: { status: 'cancelled', canceledAt: deps.now },
  })
  console.log(`${BILLING_TAG} pendiente descartada org=${organizationId} sub=${sub.id}`)
}

// ---------------------------------------------------------------------------
// Part 4: cancel, change plan / period, Socio client count, card update
// ---------------------------------------------------------------------------

/** Until when a subscription that stops charging still gives access. */
export function accessUntil(
  org: { status: string; currentPeriodEnd: Date | null; trialEndsAt: Date | null; activationSource: string | null } | null,
  sub: { currentPeriodEnd: Date | null; startDate: Date | null }
): Date | null {
  if (org?.status === 'ACTIVE' && org.currentPeriodEnd) return org.currentPeriodEnd
  if (org?.status === 'TRIALING') return org.trialEndsAt
  return sub.currentPeriodEnd ?? sub.startDate
}

/**
 * "Cancelar suscripción": Mercado Pago stops charging (PUT status cancelled);
 * access lasts until the period (or trial) end. Returns that date.
 */
export async function cancelLiveSubscription(
  deps: BillingDeps,
  organizationId: string,
  notify: (sub: { id: string; accessUntil: Date | null }) => Promise<void>
): Promise<{ accessUntil: Date | null }> {
  const subs = await organizationBillingSubscriptions(organizationId)
  const live = subs.find((s) => s.status === 'authorized' && !s.cancelAtPeriodEnd)
  if (!live?.providerSubscriptionId) throw new ActionError('INVALID', 'No tenés una suscripción activa para cancelar.')
  try {
    await deps.mp.updatePreapproval(live.providerSubscriptionId, { status: 'cancelled' })
  } catch (error) {
    console.error(`${BILLING_TAG} No se pudo cancelar el preapproval ${live.providerSubscriptionId}: ${errorText(error)}`)
    throw new ActionError('FAILED', MP_UNAVAILABLE_MESSAGE)
  }
  await prisma.billingSubscription.update({
    where: { id: live.id },
    data: { status: 'cancelled', cancelAtPeriodEnd: true, canceledAt: deps.now },
  })
  // A pending plan change has nothing left to replace.
  const change = subs.find((s) => s.replacesId === live.id && s.status === 'pending')
  if (change) await discardPendingSubscription(deps, organizationId, change.id).catch(() => undefined)
  const org = await prisma.subscription.findUnique({
    where: { organizationId },
    select: { status: true, currentPeriodEnd: true, trialEndsAt: true, activationSource: true },
  })
  const until = accessUntil(org, live)
  console.log(`${BILLING_TAG} cancelada org=${organizationId} sub=${live.id} acceso hasta ${until?.toISOString() ?? '—'}`)
  await notify({ id: live.id, accessUntil: until }).catch((error: unknown) => {
    console.error(`${BILLING_TAG} No se pudo avisar la cancelación sub=${live.id}: ${errorText(error)}`)
  })
  return { accessUntil: until }
}

/**
 * "Cambiar de plan": a new subscription (the organization's plan, the chosen
 * period) that starts charging when the current one's paid period ends. The
 * current one is cancelled once the new one is authorized (processor). No
 * proration.
 */
export async function changeSubscription(
  deps: BillingDeps,
  input: Omit<StartSubscriptionInput, 'replacesId' | 'startDate'>
): Promise<{ id: string; checkoutUrl: string }> {
  const subs = await organizationBillingSubscriptions(input.organizationId)
  const live = subs.find((s) => s.status === 'authorized' && !s.cancelAtPeriodEnd)
  if (!live) throw new ActionError('INVALID', 'No tenés una suscripción activa para cambiar.')
  const quote = await quoteForOrganization(input.organizationId, input.period, deps.config)
  if (quote.plan === live.plan && input.period === live.period) {
    throw new ActionError('INVALID', 'Ya tenés ese plan. Elegí el otro período.')
  }
  const org = await prisma.subscription.findUnique({
    where: { organizationId: input.organizationId },
    select: { status: true, currentPeriodEnd: true, trialEndsAt: true, activationSource: true },
  })
  const until = accessUntil(org, live)
  const startDate = until && until.getTime() > deps.now.getTime() ? until : null
  return startSubscription(deps, { ...input, replacesId: live.id, startDate })
}

/** The live SOCIO subscription's amount for a client count (null: no live SOCIO subscription). */
export async function socioAmountChange(
  deps: Pick<BillingDeps, 'config' | 'currentRate'>,
  organizationId: string,
  clients: number
): Promise<{
  id: string
  providerSubscriptionId: string | null
  /** The current charge (billing currency). */
  from: number
  to: PriceQuote & { clients: number }
  /** The new charge with today's rate; null when there is no usable rate. */
  charge: ChargeAmount | null
} | null> {
  const subs = await organizationBillingSubscriptions(organizationId)
  const live = subs.find((s) => s.status === 'authorized' && !s.cancelAtPeriodEnd && s.plan === 'SOCIO')
  if (!live) return null
  const to = await quoteForOrganization(organizationId, live.period, deps.config, clients)
  const charge = await chargeFor(deps, to.gross, `monto Socio org=${organizationId}`).catch(() => null)
  return { id: live.id, providerSubscriptionId: live.providerSubscriptionId, from: Number(live.amount), to, charge }
}

/**
 * After a client was added or removed: recompute the SOCIO amount (USD, then
 * pesos at today's rate) and update the preapproval
 * (auto_recurring.transaction_amount), from the next charge. Without a usable
 * rate only the USD price is stored: the pre-charge job converts it later.
 * Best effort — a failure is logged, never undoes the company.
 */
export async function syncSocioAmount(deps: BillingDeps, organizationId: string): Promise<void> {
  if (!deps.config.enabled) return
  const clients = await prisma.companyConfig.count({ where: { organizationId } })
  const change = await socioAmountChange(deps, organizationId, clients)
  if (!change?.providerSubscriptionId) return
  try {
    if (!change.charge) {
      await prisma.billingSubscription.update({ where: { id: change.id }, data: { amountUsd: change.to.gross, clients } })
      console.warn(`${BILLING_TAG} monto Socio org=${organizationId}: USD ${change.to.gross} sin cotización; se convierte antes del cobro`)
      return
    }
    if (change.charge.amount !== change.from) {
      await deps.mp.updatePreapproval(change.providerSubscriptionId, {
        auto_recurring: { transaction_amount: change.charge.amount, currency_id: change.charge.currency },
      })
    }
    await prisma.billingSubscription.update({
      where: { id: change.id },
      data: {
        amount: change.charge.amount,
        amountUsd: change.to.gross,
        clients,
        lastFxRate: change.charge.fx?.rate ?? null,
        lastFxDate: change.charge.fx ? new Date(`${change.charge.fx.date}T00:00:00Z`) : null,
        lastAmountUpdateAt: deps.now,
      },
    })
    console.log(
      `${BILLING_TAG} monto Socio org=${organizationId} ${change.from} → ${change.charge.currency} ${change.charge.amount} (USD ${change.to.gross}, ${clients} clientes)`
    )
  } catch (error) {
    console.error(`${BILLING_TAG} No se pudo actualizar el monto Socio org=${organizationId}: ${errorText(error)}`)
  }
}

/** Where the payer changes the card: Mercado Pago's subscriptions page. */
export const MP_SUBSCRIPTIONS_URL = MP_CARD_URL
