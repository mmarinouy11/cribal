import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/db/prisma'
import { isGenericText } from '@/lib/pipeline/generic-text'

// Loads the item names used by the "pedido" column. Each opportunity's own
// tenderItems are used when present; for generic-text tenders without them, the
// global_tenders copy (filled by the shared item enrichment) is the fallback — all
// fallbacks for a page are fetched in ONE query (no N+1).

export interface PedidoItemsRow {
  id: string
  externalId: string
  title: string
  description: string | null
  tenderItems: Prisma.JsonValue | null
}

/** Extract product names from a tenderItems JSON array. */
export function itemNamesFromJson(value: Prisma.JsonValue | null): string[] {
  if (!Array.isArray(value)) return []
  const names: string[] = []
  for (const item of value) {
    if (item && typeof item === 'object' && !Array.isArray(item)) {
      const name = (item as { name?: unknown }).name
      if (typeof name === 'string' && name.trim()) names.push(name.trim())
    }
  }
  return names
}

/** Item names per opportunity id, for the rows of one list page. */
export async function loadPedidoItemNames(rows: PedidoItemsRow[]): Promise<Map<string, string[]>> {
  const result = new Map<string, string[]>()
  const tenderIdsToFetch = new Set<string>()
  const oppIdsByTenderId = new Map<string, string[]>()

  for (const row of rows) {
    const own = itemNamesFromJson(row.tenderItems)
    if (own.length > 0) {
      result.set(row.id, own)
      continue
    }
    // Only generic-text tenders fall back to the global copy.
    if (row.externalId && isGenericText(row.title, row.description ?? '')) {
      tenderIdsToFetch.add(row.externalId)
      const list = oppIdsByTenderId.get(row.externalId) ?? []
      list.push(row.id)
      oppIdsByTenderId.set(row.externalId, list)
    }
  }

  if (tenderIdsToFetch.size > 0) {
    const globals = await prisma.globalTender.findMany({
      where: { tenderId: { in: [...tenderIdsToFetch] } },
      select: { tenderId: true, tenderItems: true },
    })
    for (const global of globals) {
      const names = itemNamesFromJson(global.tenderItems)
      if (names.length === 0) continue
      for (const oppId of oppIdsByTenderId.get(global.tenderId) ?? []) {
        result.set(oppId, names)
      }
    }
  }

  return result
}
