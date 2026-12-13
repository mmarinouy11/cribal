import 'dotenv/config'
import { runAwardFollowUp } from '../award-followup/job'

/**
 * Run the post-closing follow-up now (the same job the 13:20 cron runs):
 * opening records and adjudications of the calls companies worked.
 *
 *   npm run award:followup                       every call due today (real)
 *   npm run award:followup -- 1389707            these calls now, whatever the cadence (real)
 *   npm run award:followup -- --prueba [ids…]    dry run: reads ARCE and the records,
 *                                                logs what it would do, writes nothing
 *                                                (only the shared page cache)
 */
const args = process.argv.slice(2)
const dryRun = args.includes('--prueba') || args.includes('--dry-run')
const only = args.filter((a) => /^\d+$/.test(a))

runAwardFollowUp(new Date(), { dryRun, only })
  .then(() => process.exit(0))
  .catch((error) => {
    console.error('[CRIBAL][SEGUIMIENTO] Falló:', error)
    process.exit(1)
  })
