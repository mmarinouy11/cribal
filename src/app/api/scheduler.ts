import cron from 'node-cron'
import { runPipelineAllCompanies } from '@/lib/pipeline'
import { RUN_CRON, RUN_TIME_LABEL, SUBSCRIPTION_JOB_CRON, TIME_ZONE } from '@/lib/schedule'
import { runSubscriptionLifecycle } from '@/lib/subscriptions/lifecycle-job'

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
    await runSubscriptionLifecycle()
  },
  { timezone: TIME_ZONE }
)

console.log(`[CRIBAL] Scheduler iniciado — L-V ${RUN_TIME_LABEL}, suscripciones 09:00 ${TIME_ZONE}`)
