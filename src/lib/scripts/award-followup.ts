import 'dotenv/config'
import { runAwardFollowUp } from '../award-followup/job'

/**
 * Run the post-closing follow-up now (the same job the 13:20 cron runs):
 * opening records and adjudications of the calls companies worked.
 *
 *   npm run award:followup                         every call due today (real)
 *   npm run award:followup -- 1389707              these calls now, whatever the cadence (real)
 *   npm run award:followup -- --prueba [ids…]      dry run: reads ARCE and the records,
 *                                                  logs what it would do, writes nothing
 *                                                  (only the shared page cache)
 *   --debug              per call: page read (cache / network), Aclaraciones entries,
 *                        documents, candidates, downloads and why each is or is not the acta
 *   --sin-cache          read the call pages from ARCE, never from the day's cache
 *   --save-html <dir>    save each page read in <dir> (and its "Apertura electrónica" page, if a link)
 */
const args = process.argv.slice(2)
const flag = (...names: string[]) => names.some((n) => args.includes(n))
const saveAt = args.indexOf('--save-html')
const saveHtmlDir = saveAt >= 0 ? (args[saveAt + 1] ?? null) : null
if (saveAt >= 0 && (!saveHtmlDir || saveHtmlDir.startsWith('--'))) {
  console.error('Uso: --save-html <carpeta>')
  process.exit(1)
}

runAwardFollowUp(new Date(), {
  dryRun: flag('--prueba', '--dry-run'),
  debug: flag('--debug'),
  noCache: flag('--sin-cache', '--no-cache'),
  saveHtmlDir,
  only: args.filter((a, i) => /^\d+$/.test(a) && args[i - 1] !== '--save-html'),
})
  .then(() => process.exit(0))
  .catch((error) => {
    console.error('[CRIBAL][SEGUIMIENTO] Falló:', error)
    process.exit(1)
  })
