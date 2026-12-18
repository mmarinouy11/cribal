// PAG1: the production wiring of the billing processor (Prisma, Mercado Pago,
// mails, the invoice hook) and the daily entry point.

import { billingConfig } from './config'
import { mpClient } from './mp-client'
import { prismaBillingRepo } from './repo'
import { notifyBilling } from './notify'
import { onPaymentApproved } from './invoice'
import { runBillingJob, type BillingJobSummary, type ProcessorDeps } from './processor'

export function defaultProcessorDeps(): ProcessorDeps {
  return {
    repo: prismaBillingRepo,
    mp: mpClient(),
    config: billingConfig(),
    now: () => new Date(),
    notify: notifyBilling,
    onPaymentApproved,
  }
}

/**
 * The daily billing job (runs right before the subscription lifecycle job, at
 * 09:00 Montevideo, outside the 11:30–13:30 criba window). No-op unless
 * BILLING_ENABLED.
 */
export async function runDailyBilling(): Promise<BillingJobSummary | null> {
  const deps = defaultProcessorDeps()
  if (!deps.config.enabled) return null
  const summary = await runBillingJob(deps)
  console.log(
    `[CRIBAL][BILLING] job diario: sincronizadas=${summary.synced} reintentos=${summary.retried} activadas=${summary.activated} vencidas=${summary.expired} canceladas=${summary.canceled} errores=${summary.errors}`
  )
  return summary
}
