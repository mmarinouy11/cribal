import 'dotenv/config'
import { prisma } from '../db/prisma'
import { runUnscoped } from '../db/unscoped'
import { loadFallbackBuyers } from '../opportunities/buyer'

/**
 * MAIL1.4: fill the organismo of opportunities saved without one, from the
 * call's detail-page heading / feed title on global_tenders, else its newest
 * raw publication (the same fallback the digest and the UI use at render time).
 * Never guesses: rows without any source are left empty.
 *
 * Usage: npm run opportunities:backfill-buyer            (dry-run)
 *        npm run opportunities:backfill-buyer -- --apply (write)
 */
const CHUNK = 200

async function main(): Promise<void> {
  const apply = process.argv.includes('--apply')
  const rows = await runUnscoped('opportunities:backfill-buyer maintenance scan', () =>
    prisma.opportunity.findMany({
      where: { OR: [{ organismo: null }, { organismo: '' }] },
      select: {
        id: true,
        companyId: true,
        organismo: true,
        externalId: true,
        opportunityId: true,
        title: true,
        source: true,
        company: { select: { companyName: true } },
      },
      orderBy: [{ companyId: 'asc' }, { createdAt: 'desc' }],
    })
  )

  const found = new Map<string, string>()
  for (let i = 0; i < rows.length; i += CHUNK) {
    const chunk = rows.slice(i, i + CHUNK)
    const buyers = await runUnscoped('opportunities:backfill-buyer fallback lookup', () => loadFallbackBuyers(chunk))
    for (const [id, buyer] of buyers) found.set(id, buyer)
  }

  console.log(`[BACKFILL-BUYER] ${apply ? 'APLICAR' : 'DRY-RUN'}`)
  console.log(`[BACKFILL-BUYER] oportunidades sin organismo: ${rows.length}`)
  console.log(`[BACKFILL-BUYER] con organismo encontrado: ${found.size}`)
  console.log(`[BACKFILL-BUYER] sin fuente (quedan vacías): ${rows.length - found.size}`)
  const examples = rows.filter((row) => found.has(row.id)).slice(0, 5)
  for (const row of examples) {
    console.log(`  - ${row.company.companyName} · ${row.opportunityId} · "${row.title.slice(0, 70)}" → ${found.get(row.id)}`)
  }

  if (!apply) {
    console.log('[BACKFILL-BUYER] Dry-run: no se modificó nada. Usá --apply para guardar.')
    return
  }
  let updated = 0
  for (const row of rows) {
    const buyer = found.get(row.id)
    if (!buyer) continue
    // Only rows still without an organismo at this moment.
    const result = await prisma.opportunity.updateMany({
      where: { id: row.id, companyId: row.companyId, OR: [{ organismo: null }, { organismo: '' }] },
      data: { organismo: buyer },
    })
    updated += result.count
  }
  console.log(`[BACKFILL-BUYER] actualizadas: ${updated}`)
}

main()
  .catch((error: unknown) => {
    console.error(error)
    process.exitCode = 1
  })
  .finally(() => void prisma.$disconnect())
