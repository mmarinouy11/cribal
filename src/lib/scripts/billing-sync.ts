import 'dotenv/config'
import { prisma } from '../db/prisma'
import { syncSubscriptionFromMp } from '../billing/processor'
import { defaultProcessorDeps } from '../billing/runtime'

/**
 * PAG1.5: re-read card subscriptions from Mercado Pago and apply what the
 * webhook would. Dry run by default (shows the change, writes nothing).
 *
 *   npm run billing:sync                      every pending or authorized subscription, dry run
 *   npm run billing:sync -- --apply           apply
 *   npm run billing:sync -- --sub <id>        one subscription (Cribal id)
 */
function arg(name: string): string | null {
  const i = process.argv.indexOf(name)
  return i >= 0 ? process.argv[i + 1] ?? null : null
}

async function main(): Promise<void> {
  const apply = process.argv.includes('--apply')
  const one = arg('--sub')
  if (process.argv.includes('--sub') && !one) throw new Error('Uso: npm run billing:sync -- --sub <id> [--apply]')
  const deps = defaultProcessorDeps()
  const ids = one ? [one] : await deps.repo.syncableSubscriptionIds()
  console.log(`[BILLING-SYNC] ${apply ? 'APLICANDO' : 'dry-run (sin --apply no se escribe nada)'} · ${ids.length} suscripción(es) · MP_ENV=${deps.config.mpEnv}`)
  let changed = 0
  let failed = 0
  for (const id of ids) {
    try {
      const result = await syncSubscriptionFromMp(deps, id, { apply })
      if (!result) {
        console.log(`[BILLING-SYNC] ${id}: no existe en Cribal`)
        failed++
        continue
      }
      if (result.changes.length > 0) changed++
      console.log(
        `[BILLING-SYNC] ${id}: ${result.from} → ${result.to} (MP ${result.mpStatus ?? '—'})${result.changes.length ? ` · ${apply ? 'cambió' : 'cambiaría'}: ${result.changes.join(', ')}` : ' · sin cambios'}`
      )
    } catch (error) {
      failed++
      console.log(`[BILLING-SYNC] ${id}: ERROR ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  console.log(`[BILLING-SYNC] ${changed} con cambios${apply ? '' : ' (no aplicados)'}, ${failed} con error`)
}

main()
  .catch((error: unknown) => {
    console.error(error)
    process.exitCode = 1
  })
  .finally(() => prisma.$disconnect())
