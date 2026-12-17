import cron from 'node-cron'
import { runPipelineAllCompanies } from '@/lib/pipeline'
import { FX_AMOUNT_JOB_CRON, FX_RATE_JOB_CRON, RUN_CRON, RUN_TIME_LABEL, SUBSCRIPTION_JOB_CRON, TIME_ZONE } from '@/lib/schedule'
import { runSubscriptionLifecycle } from '@/lib/subscriptions/lifecycle-job'
import { runDailyBilling } from '@/lib/billing/runtime'
import { isBillingEnabled } from '@/lib/billing/config'
import { runDailyFxRates } from '@/lib/fx/job'
import { runDailyFxAmountUpdate } from '@/lib/billing/fx-update'

// Monday–Friday at the run hour in Montevideo time. Railway uses its own cron job
// in production; this scheduler is for local development. Both derive the hour
// from src/lib/schedule.ts.
cron.schedule(
  RUN_CRON,
  async () => {
    await runPipelineAllCompanies('cron')
  },
  { timezone: TIME_ZONE }
)

// Every day at 09:00 Montevideo: trial reminders, extension and expiry.
cron.schedule(
  SUBSCRIPTION_JOB_CRON,
  async () => {
    // PAG1: card billing first (activations at the start date, grace expiry,
    // cancellations), so the lifecycle job sees the updated state.
    try {
      await runDailyBilling()
    } catch (err) {
      console.error('[CRIBAL][BILLING] Error en el job diario de cobros:', err)
    }
    await runSubscriptionLifecycle()
  },
  { timezone: TIME_ZONE }
)

// PAG1.2: BCU rates at 09:30; peso amounts recalculated at 06:00 before charges.
cron.schedule(FX_RATE_JOB_CRON, async () => {
  if (isBillingEnabled()) await runDailyFxRates().catch((err: unknown) => console.error('[CRIBAL][FX]', err))
}, { timezone: TIME_ZONE })
cron.schedule(FX_AMOUNT_JOB_CRON, async () => {
  if (isBillingEnabled()) await runDailyFxAmountUpdate().catch((err: unknown) => console.error('[CRIBAL][BILLING][FX]', err))
}, { timezone: TIME_ZONE })

console.log(`[CRIBAL] Scheduler iniciado — L-V ${RUN_TIME_LABEL}, suscripciones 09:00 ${TIME_ZONE}`)
