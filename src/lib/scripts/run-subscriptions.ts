import 'dotenv/config'
import { prisma } from '../db/prisma'
import { runSubscriptionLifecycle } from '../subscriptions/lifecycle-job'

/**
 * Run the daily subscription job once (reminders, extension, expiry) — the same
 * code the 09:00 cron runs. Sends real emails.
 *
 *   npm run subs:run
 */
runSubscriptionLifecycle()
  .catch((error) => {
    console.error('[CRIBAL][SUBS] Error:', error)
    process.exitCode = 1
  })
  .finally(() => void prisma.$disconnect())
