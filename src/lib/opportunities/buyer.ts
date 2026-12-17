// MAIL1.4: an opportunity saved without an organismo (its feed title had no
// "| Organismo" part, e.g. Convenio Marco calls) still has a buyer: the
// detail-page heading ("Convenio Marco 8/2026 <span>UACM - ARCE</span>") or the
// feed title stored on global_tenders, else the newest raw publication of the
// call. Used at render time (digest, 09:00 mail, UI) and by the backfill
// script; never guessed — no source, no organismo.

import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/db/prisma'
import { cleanTenderTitle } from '@/lib/text/tender-title'
import { arceTenderId } from './closing-evidence'
import { parseDetailHeading } from './manual-add'

/** The buyer in what global_tenders holds for a call: the detail heading, else the feed title's last "|" part. Pure. */
export function buyerFromGlobal(row: { title: string | null; detailHtml: string | null }): string | null {
  if (row.detailHtml) {
    const fromHeading = parseDetailHeading(row.detailHtml).organismo.trim()
    if (fromHeading) return fromHeading
  }
  const title = row.title ? cleanTenderTitle(row.title) : ''
  const parts = title.split('|').map((part) => part.trim())
  return parts.length > 1 && parts[parts.length - 1] ? parts[parts.length - 1] : null
}

/** The organismo of a raw publication's normalized tender, when present. Pure. */
export function buyerFromRaw(normalized: Prisma.JsonValue | null): string | null {
  if (!normalized || typeof normalized !== 'object' || Array.isArray(normalized)) return null
  const value = (normalized as Record<string, unknown>).organismo
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

interface BuyerRow {
  id: string
  companyId: string
  organismo: string | null
  externalId: string | null
  opportunityId: string
}

/** The fallback buyer of every row without one, by opportunity id (rows with an organismo are skipped). */
export async function loadFallbackBuyers(rows: readonly BuyerRow[]): Promise<Map<string, string>> {
  const result = new Map<string, string>()
  const missing = rows.filter((row) => !row.organismo?.trim())
  if (missing.length === 0) return result
  const tenderIds = [...new Set(missing.map(arceTenderId).filter(Boolean))]
  if (tenderIds.length === 0) return result

  const globals = await prisma.globalTender.findMany({
    where: { tenderId: { in: tenderIds } },
    select: { tenderId: true, title: true, detailHtml: true },
  })
  const byTender = new Map<string, string>()
  for (const row of globals) {
    const buyer = buyerFromGlobal(row)
    if (buyer) byTender.set(row.tenderId, buyer)
  }

  const stillMissing = tenderIds.filter((id) => !byTender.has(id))
  if (stillMissing.length > 0) {
    const companyIds = [...new Set(missing.map((row) => row.companyId))]
    const raws = await prisma.rawPublication.findMany({
      where: { tenderId: { in: stillMissing }, run: { companyId: { in: companyIds } } },
      orderBy: { createdAt: 'desc' },
      select: { tenderId: true, normalized: true },
    })
    for (const raw of raws) {
      if (byTender.has(raw.tenderId)) continue // newest first: keep the first found
      const buyer = buyerFromRaw(raw.normalized)
      if (buyer) byTender.set(raw.tenderId, buyer)
    }
  }

  for (const row of missing) {
    const buyer = byTender.get(arceTenderId(row))
    if (buyer) result.set(row.id, buyer)
  }
  return result
}

/** The rows with their organismo filled from the fallback when they had none (copies; never stored). */
export async function withFallbackBuyers<T extends BuyerRow>(rows: T[]): Promise<T[]> {
  const buyers = await loadFallbackBuyers(rows)
  if (buyers.size === 0) return rows
  return rows.map((row) => (buyers.has(row.id) ? { ...row, organismo: buyers.get(row.id) ?? null } : row))
}
