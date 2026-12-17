// PAG1: billing operations against the database and Mercado Pago. The caller
// (a server action) has already authorized the user on the organization; the
// Mercado Pago client, the settings and the clock are injected (tests).

import type { BillingCycle } from '@prisma/client'
import { prisma } from '@/lib/db/prisma'
import { ActionError, NotFoundError } from '@/lib/authz/action-result'
import { getSiteUrl } from '@/lib/site-url'
import { billingConfig, type BillingConfig } from './config'
import { PriceUnavailableError, quotePrice, type PriceQuote } from './catalog'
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
}

export function defaultBillingDeps(): BillingDeps {
  return { mp: mpClient(), config: billingConfig(), now: new Date(), siteUrl: getSiteUrl() }
}

export const BILLING_DISABLED_MESSAGE = 'La suscripción con tarjeta todavía no está disponible.'
export const MP_UNAVAILABLE_MESSAGE = 'No pudimos conectar con Mercado Pago. Probá de nuevo en unos minutos.'

/** Where Mercado Pago sends the payer back. */
export function returnUrl(siteUrl: string): string {
  return `${siteUrl.replace(/\/+$/, '')}/plan?mp=return`
}

function errorText(error: unknown): string {
  if (error instanceof MpApiError) return `${error.status} ${JSON.stringify(error.body)}`
  return error instanceof Error ? error.message : String(error)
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
  try {
    return { ...quotePrice(plan, period, config, { clients }), clients }
  } catch (error) {
    if (error instanceof PriceUnavailableError) throw new ActionError('FAILED', BILLING_DISABLED_MESSAGE)
    throw error
  }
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
  const startDate = input.startDate !== undefined ? input.startDate : subscriptionStartDate(org.subscription, deps.now)
  const row = await prisma.billingSubscription.create({
    data: {
      companyId: input.companyId,
      organizationId: org.id,
      plan: quote.plan,
      period: input.period,
      currency: quote.currency,
      amount: quote.gross,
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
        payerEmail: input.payerEmail,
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
      `${BILLING_TAG} alta org=${org.id} company=${input.companyId} sub=${row.id} preapproval=${preapproval.id} ${quote.plan}/${input.period} ${quote.currency} ${quote.gross}`
    )
    return { id: row.id, checkoutUrl: url }
  } catch (error) {
    await prisma.billingSubscription.delete({ where: { id: row.id } }).catch(() => undefined)
    console.error(`${BILLING_TAG} No se pudo crear la suscripción en Mercado Pago org=${org.id}: ${errorText(error)}`)
    throw new ActionError('FAILED', MP_UNAVAILABLE_MESSAGE)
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
