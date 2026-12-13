import 'dotenv/config'
import { runAwardFollowUp } from '../award-followup/job'

/**
 * Run the post-closing follow-up now (the same job the 13:20 cron runs):
 * opening records and adjudications of the calls companies worked.
 *
 * Run with: npm run award:followup
 */
runAwardFollowUp()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error('[CRIBAL][SEGUIMIENTO] Falló:', error)
    process.exit(1)
  })
