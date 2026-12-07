import 'dotenv/config'
import { prisma } from '../db/prisma'
import { runUnscoped } from '../db/unscoped'
import { adjudicationState } from '../scraper/arce-parser'
import { arceTenderId, staleOpenReason } from '../opportunities/closing-evidence'
import { formatDateDMY } from '../format'

/**
 * One-off cleanup of tenders that leaked as open/relevant (see the fix for the
 * 07/12 run): NUEVA pipeline opportunities that are
 *  - resolved in ARCE (the enrichment stored an adjudication, or the cached
 *    detail page shows adjudicada / desierta / sin efecto / rechazada…), or
 *  - without closing date and published more than 21 days ago.
 *
 * Dry-run by default: prints company, title, publication date and reason.
 * With APPLY=1 marks them CERRADA (only rows still NUEVA at that moment).
 *
 * Usage: npm run fix:stale-open          (dry-run)
 *        APPLY=1 npm run fix:stale-open  (apply)
 */
async function main(): Promise<void> {
  const apply = process.env.APPLY === '1'
  const now = new Date()

  // Cross-company maintenance scan: every company's NUEVA pipeline rows.
  const candidates = await runUnscoped('fix:stale-open maintenance scan', () =>
    prisma.opportunity.findMany({
      where: { status: 'NUEVA', source: { not: 'onboarding' } },
      select: {
        id: true,
        companyId: true,
        opportunityId: true,
        externalId: true,
        title: true,
        status: true,
        closingDate: true,
        publicationDate: true,
        similarAdjudications: true,
        company: { select: { companyName: true } },
      },
      orderBy: [{ companyId: 'asc' }, { publicationDate: 'asc' }],
    })
  )

  // The cached ARCE detail pages of those tenders (shared table, bare ARCE id).
  const tenderIds = [...new Set(candidates.map((o) => arceTenderId(o)))]
  const pages = tenderIds.length
    ? await prisma.globalTender.findMany({
        where: { tenderId: { in: tenderIds }, detailHtml: { not: null } },
        select: { tenderId: true, detailHtml: true },
      })
    : []
  const stateByTender = new Map(pages.map((p) => [p.tenderId, p.detailHtml ? adjudicationState(p.detailHtml) : null]))

  const toClose: { id: string; line: string }[] = []
  for (const opp of candidates) {
    const reason = staleOpenReason(opp, stateByTender.get(arceTenderId(opp)) ?? null, now)
    if (!reason) continue
    const published = opp.publicationDate ? formatDateDMY(opp.publicationDate) : 'sin fecha'
    toClose.push({
      id: opp.id,
      line: `  ${opp.company.companyName} | ${opp.title.slice(0, 90)} | publicada ${published} | ${reason}`,
    })
  }

  console.log(
    `[CRIBAL][FIX] ${candidates.length} oportunidad(es) NUEVA del pipeline revisadas; ${toClose.length} a cerrar${apply ? '' : ' (dry-run)'}:`
  )
  for (const row of toClose) console.log(row.line)

  if (!apply) {
    if (toClose.length > 0) console.log('[CRIBAL][FIX] Para aplicar: APPLY=1 npm run fix:stale-open')
    return
  }
  if (toClose.length === 0) return
  const result = await runUnscoped('fix:stale-open apply', () =>
    prisma.opportunity.updateMany({
      where: { id: { in: toClose.map((r) => r.id) }, status: 'NUEVA' },
      data: { status: 'CERRADA' },
    })
  )
  console.log(`[CRIBAL][FIX] ${result.count} oportunidad(es) marcadas CERRADA.`)
}

main()
  .catch((error) => {
    console.error('[CRIBAL][FIX] fix:stale-open falló:', error)
    process.exitCode = 1
  })
  .finally(() => prisma.$disconnect())
