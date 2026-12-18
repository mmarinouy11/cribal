import cron from 'node-cron'
import { runPipelineAllCompanies } from '@/lib/pipeline'
import { ARCE_HEALTH_CRON, AWARD_FOLLOWUP_CRON, ARCE_HEALTH_RETRY_CRON, CONDITIONS_JOB_CRON, FX_AMOUNT_JOB_CRON, FX_RATE_JOB_CRON, MORNING_JOB_CRON, RUN_CRON, RUN_TIME_LABEL, SUBSCRIPTION_JOB_CRON, TIME_ZONE } from '@/lib/schedule'
import { runMorningEmails } from '@/lib/email/morning'
import { runAwardFollowUp } from '@/lib/award-followup/job'
import { runArceHealthCheck } from '@/lib/arce/health-job'
import { kickConditionsWorker, runDailyConditionsJob } from '@/lib/tender-conditions/queue'
import { runSubscriptionLifecycle } from '@/lib/subscriptions/lifecycle-job'
import { runDailyBilling } from '@/lib/billing/runtime'
import { isBillingEnabled } from '@/lib/billing/config'
import { runDailyFxRates } from '@/lib/fx/job'
import { runDailyFxAmountUpdate } from '@/lib/billing/fx-update'

let cronStarted = false

/**
 * Start the in-process pipeline scheduler. Runs inside the Next.js Node server
 * (via instrumentation.ts) so scheduling no longer depends on an external Railway
 * cron service. Idempotent — guarded so it only registers once per process.
 */
export function startPipelineCron() {
  if (cronStarted) {
    console.log('[CRIBAL][CRON] Ya iniciado, omitiendo')
    return
  }
  cronStarted = true

  // Monday–Friday at the run hour in Montevideo time (shared with the banner).
  cron.schedule(
    RUN_CRON,
    async () => {
      console.log('[CRIBAL][CRON] Iniciando pipeline automático...')
      try {
        await runPipelineAllCompanies('cron')
      } catch (err) {
        console.error('[CRIBAL][CRON] Error en pipeline automático:', err)
      }
    },
    { timezone: TIME_ZONE }
  )

  // Every day at 09:00 Montevideo, separate from the criba: trial reminders,
  // automatic extension and expiry (subscriptions/lifecycle-job.ts).
  cron.schedule(
    SUBSCRIPTION_JOB_CRON,
    async () => {
      try {
        // PAG1: card billing first (activations at the start date, grace expiry,
        // cancellations), so the lifecycle job sees the updated state.
        try {
          await runDailyBilling()
        } catch (err) {
          console.error('[CRIBAL][BILLING] Error en el job diario de cobros:', err)
        }
        await runSubscriptionLifecycle()
      } catch (err) {
        console.error('[CRIBAL][SUBS] Error en el job diario de suscripciones:', err)
      }
    },
    { timezone: TIME_ZONE }
  )

  // Every day at 06:40 Montevideo: pliego conditions of open calls whose
  // documents changed are regenerated, and the day's token summary is logged.
  cron.schedule(CONDITIONS_JOB_CRON, () => runDailyConditionsJob(), { timezone: TIME_ZONE })

  // PAG1.2 (BILLING_ENABLED): every day at 09:30 Montevideo, the BCU exchange
  // rate of the last published business day (fx/job.ts).
  cron.schedule(
    FX_RATE_JOB_CRON,
    async () => {
      if (!isBillingEnabled()) return
      try {
        await runDailyFxRates()
      } catch (err) {
        console.error('[CRIBAL][FX] Error en el job de cotizaciones:', err)
      }
    },
    { timezone: TIME_ZONE }
  )

  // PAG1.2 — every day at 06:00 Montevideo: before each charge, the peso
  // amount of subscriptions charged within the window is recalculated with
  // the current BCU rate (billing/fx-update.ts).
  cron.schedule(
    FX_AMOUNT_JOB_CRON,
    async () => {
      if (!isBillingEnabled()) return
      try {
        await runDailyFxAmountUpdate()
      } catch (err) {
        console.error('[CRIBAL][BILLING][FX] Error en la actualización de montos:', err)
      }
    },
    { timezone: TIME_ZONE }
  )

  // Every day at 09:00 Montevideo: ONE "Cierran hoy" e-mail per recipient (the
  // calls being worked that close today + gestiones due today); on weekends only
  // when something closes that day. Idempotent per recipient and day.
  cron.schedule(MORNING_JOB_CRON, () => runMorningEmails(), { timezone: TIME_ZONE })

  // Monday–Friday before the criba: can this server read ARCE? 11:30, and a
  // retry at 11:45 after a failure; ADMIN_ALERT_EMAIL is told each time it fails.
  cron.schedule(ARCE_HEALTH_CRON, () => runArceHealthCheck(1), { timezone: TIME_ZONE })
  cron.schedule(ARCE_HEALTH_RETRY_CRON, () => runArceHealthCheck(2), { timezone: TIME_ZONE })

  // Every day at 13:20 Montevideo (after the 12:00 criba refreshed the feeds):
  // opening records and adjudications of the calls companies worked, for 180
  // days after their closing. Public ARCE data, paced and cached.
  cron.schedule(AWARD_FOLLOWUP_CRON, () => runAwardFollowUp(), { timezone: TIME_ZONE })

  // Resume whatever the queue held when the server restarted.
  kickConditionsWorker()

  console.log(
    `[CRIBAL][CRON] Scheduler iniciado — criba L-V ${RUN_TIME_LABEL}, suscripciones y "Cierran hoy" todos los días 09:00, condiciones de pliego 06:40, chequeo de ARCE L-V 11:30/11:45, seguimiento de cerrados 13:20 ${TIME_ZONE}`
  )
}
