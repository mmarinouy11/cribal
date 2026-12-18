import 'dotenv/config'
import { prisma } from '../db/prisma'
import { bcuClient } from '../fx/bcu-client'
import { fetchRates, minusDays, saveScreened } from '../fx/job'
import { prismaRateStore } from '../fx/rates'
import { fxSeries } from '../fx/series'

/**
 * PAG1.2: load the BCU rate history (idempotent: existing days are updated).
 * Usage: npm run fx:backfill -- --days 30
 */
async function main(): Promise<void> {
  const i = process.argv.indexOf('--days')
  const days = i >= 0 ? Number(process.argv[i + 1]) : 30
  if (!Number.isInteger(days) || days < 1 || days > 3650) throw new Error('Uso: npm run fx:backfill -- --days 30')
  const client = bcuClient()
  const series = fxSeries()
  const to = await client.lastClosingDate()
  const from = minusDays(to, days)
  const rates = await fetchRates({ client, series }, from, to)
  const { accepted, rejected } = await saveScreened({ store: prismaRateStore, series }, rates)
  console.log(
    `[CRIBAL][FX] ${series.name} (BCU ${series.bcuCode} ${series.field}) ${from} → ${to}: ${accepted.length} día(s) guardado(s), ${rejected.length} sospechosa(s) descartada(s)`
  )
  for (const r of rates.slice(-5)) console.log(`  ${r.date}  ${r.rate}`)
}

main()
  .catch((error) => {
    console.error('[CRIBAL][FX] backfill falló:', error)
    process.exitCode = 1
  })
  .finally(() => prisma.$disconnect())
