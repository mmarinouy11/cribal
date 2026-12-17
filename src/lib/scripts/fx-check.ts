import 'dotenv/config'
import { prisma } from '../db/prisma'
import { bcuClient } from '../fx/bcu-client'
import { minusDays } from '../fx/job'
import { fxMaxAgeDays, getCurrentRate, prismaRateStore } from '../fx/rates'
import { fxSeries } from '../fx/series'

/**
 * PAG1.2: the last stored rate and whether it is usable, then a live call to
 * the BCU service (last closing day, its quote for the series and the
 * currencies offered). Writes nothing.
 * Usage: npm run fx:check
 */
async function main(): Promise<void> {
  const series = fxSeries()
  console.log(`[FX-CHECK] Serie: ${series.name} (BCU moneda ${series.bcuCode}, ${series.field === 'TCC' ? 'comprador' : 'vendedor'})`)
  const stored = await prismaRateStore.latest(series.name)
  const current = await getCurrentRate({ series, alert: false })
  console.log(
    `[FX-CHECK] Última guardada: ${stored ? `${stored.date} = ${stored.rate}` : 'ninguna'} → ${current.ok ? 'vigente' : `NO usable (${current.reason}, máx. ${fxMaxAgeDays()} días)`}`
  )

  const client = bcuClient()
  const closing = await client.lastClosingDate()
  console.log(`[FX-CHECK] BCU último cierre: ${closing}`)
  const quotes = await client.quotes(series.bcuCode, minusDays(closing, 6), closing)
  for (const q of quotes) console.log(`  ${q.date}  ${q.code} ${q.name} (${q.iso}, ${q.issuer})  compra ${q.buy}  venta ${q.sell}`)
  const currencies = await client.currencies()
  console.log(`[FX-CHECK] Monedas ofrecidas (${currencies.length}):`)
  for (const c of currencies) console.log(`  ${c.code}  ${c.name}`)
}

main()
  .catch((error) => {
    console.error('[FX-CHECK] Falló:', error)
    process.exitCode = 1
  })
  .finally(() => prisma.$disconnect())
