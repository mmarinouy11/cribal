import cron from 'node-cron'
import { runPipelineAllCompanies } from '@/lib/pipeline'
import { RUN_CRON, RUN_TIME_LABEL, SUBSCRIPTION_JOB_CRON, TIME_ZONE } from '@/lib/schedule'
import { runSubscriptionLifecycle } from '@/lib/subscriptions/lifecycle-job'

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
        await runSubscriptionLifecycle()
      } catch (err) {
        console.error('[CRIBAL][SUBS] Error en el job diario de suscripciones:', err)
      }
    },
    { timezone: TIME_ZONE }
  )

  console.log(
    `[CRIBAL][CRON] Scheduler iniciado — criba L-V ${RUN_TIME_LABEL}, suscripciones todos los días 09:00 ${TIME_ZONE}`
  )
}
