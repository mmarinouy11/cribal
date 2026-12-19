import 'dotenv/config'
import type { Prisma } from '@prisma/client'
import { prisma } from '../db/prisma'
import { runUnscoped } from '../db/unscoped'
import { cleanTenderTitle } from '../text/tender-title'
import { fixArceInvertedQuestion } from '../text/arce-quirks'
import { naturalizeLegacyItemsTitle } from '../opportunities/opportunity-labels'

/**
 * Clean the stored feed texts of tenders. Touches only values whose cleaned
 * form differs:
 *  - MAIL1.2: HTML entities ("&nbsp;"), runs of spaces and a trailing
 *    "Publicado: dd/mm/yyyy hh:mmhs" in opportunities.title / .description and
 *    global_tenders.title;
 *  - AJUSTES1: ARCE's "¿" placeholders for lost dashes and quotes ("Filtros ¿
 *    Marca CLEAR" → "Filtros – Marca CLEAR") in titles, descriptions, objects
 *    and item names / characteristics of opportunities, failed_tenders,
 *    global_tenders and niches;
 *  - AJUSTES1: niche labels stored with an older item title ("Ítems: A, B
 *    (+3 más)", "A, b y 3 ítems más") get the natural one ("A, b y 3 más").
 *
 *   npm run tenders:clean-titles             dry run: "antes → después" and the count
 *   npm run tenders:clean-titles -- --apply  update the database
 */
const APPLY = process.argv.includes('--apply')
const SHOW = 50

type Table = 'opportunities' | 'failed_tenders' | 'global_tenders' | 'niches'
type TextField = 'title' | 'description' | 'objectDescription' | 'label'

interface Change {
  table: Table
  field: TextField | 'tenderItems'
  id: string
  /** Owning company for tenant tables (the update is scoped to it); null for global_tenders. */
  companyId: string | null
  before: string
  after: string
  /** The repaired items, when field is tenderItems. */
  items?: Prisma.InputJsonValue
}

/** A text field's change, if its cleaned value differs. */
function textChange(
  table: Table,
  field: TextField,
  row: { id: string; companyId: string | null },
  value: string | null,
  clean: (value: string) => string
): Change[] {
  if (value === null) return []
  const after = clean(value)
  return after !== value ? [{ table, field, id: row.id, companyId: row.companyId, before: value, after }] : []
}

/** Repair "¿" in every string of a stored TenderItem[] (name, characteristics). Null when nothing changes. */
function fixItems(value: Prisma.JsonValue | null): Prisma.JsonValue | null {
  if (!Array.isArray(value)) return null
  let changed = false
  const fix = (text: string): string => {
    const after = fixArceInvertedQuestion(text)
    if (after !== text) changed = true
    return after
  }
  const fixed = value.map((item) => {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) return item
    const out: Record<string, Prisma.JsonValue> = {}
    for (const [key, field] of Object.entries(item)) {
      if (typeof field === 'string') out[key] = fix(field)
      else if (key === 'characteristics' && field && typeof field === 'object' && !Array.isArray(field)) {
        out[key] = Object.fromEntries(
          Object.entries(field).map(([label, v]) => [fix(label), typeof v === 'string' ? fix(v) : (v as Prisma.JsonValue)])
        )
      } else out[key] = field as Prisma.JsonValue
    }
    return out
  })
  return changed ? fixed : null
}

function itemsChange(table: Table, row: { id: string; companyId: string | null }, value: Prisma.JsonValue | null): Change[] {
  const fixed = fixItems(value)
  if (fixed === null) return []
  const names = (v: Prisma.JsonValue | null) =>
    Array.isArray(v) ? v.map((i) => (i && typeof i === 'object' && !Array.isArray(i) ? String(i.name ?? '') : '')).join(' | ') : ''
  return [{ table, field: 'tenderItems', id: row.id, companyId: row.companyId, before: names(value), after: names(fixed), items: fixed as Prisma.InputJsonValue }]
}

/** Ids of rows whose stored items mention "¿" (JSON text search, so the items are not all loaded). */
async function idsWithMarkInItems(table: 'opportunities' | 'failed_tenders' | 'global_tenders'): Promise<string[]> {
  const idColumn = table === 'global_tenders' ? '"tenderId"' : 'id'
  const rows = await prisma.$queryRawUnsafe<{ id: string }[]>(
    `SELECT ${idColumn} AS id FROM ${table} WHERE "tenderItems"::text LIKE '%¿%'`
  )
  return rows.map((r) => r.id)
}

const MARK = '¿'
const hasMark = { contains: MARK }

async function collect(): Promise<Change[]> {
  return runUnscoped('tenders:clean-titles: feed texts of every company (maintenance script)', async () => {
    const [opportunities, tenders] = await Promise.all([
      prisma.opportunity.findMany({ select: { id: true, companyId: true, title: true, description: true } }),
      prisma.globalTender.findMany({ select: { tenderId: true, title: true } }),
    ])
    const [oppObjects, failures, tenderObjects, niches] = await Promise.all([
      prisma.opportunity.findMany({ where: { objectDescription: hasMark }, select: { id: true, companyId: true, objectDescription: true } }),
      prisma.failedTender.findMany({
        where: { OR: [{ title: hasMark }, { description: hasMark }, { objectDescription: hasMark }] },
        select: { id: true, companyId: true, title: true, description: true, objectDescription: true },
      }),
      prisma.globalTender.findMany({ where: { objectDescription: hasMark }, select: { tenderId: true, objectDescription: true } }),
      prisma.niche.findMany({
        where: { OR: [{ label: hasMark }, { objectDescription: hasMark }, { label: { startsWith: 'Ítems:' } }, { label: { contains: ' más' } }] },
        select: { id: true, companyId: true, label: true, objectDescription: true },
      }),
    ])
    const [oppItemIds, failureItemIds, tenderItemIds] = await Promise.all([
      idsWithMarkInItems('opportunities'),
      idsWithMarkInItems('failed_tenders'),
      idsWithMarkInItems('global_tenders'),
    ])
    const [oppItems, failureItems, tenderItems] = await Promise.all([
      prisma.opportunity.findMany({ where: { id: { in: oppItemIds } }, select: { id: true, companyId: true, tenderItems: true } }),
      prisma.failedTender.findMany({ where: { id: { in: failureItemIds } }, select: { id: true, companyId: true, tenderItems: true } }),
      prisma.globalTender.findMany({ where: { tenderId: { in: tenderItemIds } }, select: { tenderId: true, tenderItems: true } }),
    ])

    const global = (id: string) => ({ id, companyId: null })
    return [
      ...opportunities.flatMap((o) => [
        ...textChange('opportunities', 'title', o, o.title, cleanTenderTitle),
        ...textChange('opportunities', 'description', o, o.description, cleanTenderTitle),
      ]),
      ...oppObjects.flatMap((o) => textChange('opportunities', 'objectDescription', o, o.objectDescription, fixArceInvertedQuestion)),
      ...oppItems.flatMap((o) => itemsChange('opportunities', o, o.tenderItems)),
      ...failures.flatMap((f) => [
        ...textChange('failed_tenders', 'title', f, f.title, fixArceInvertedQuestion),
        ...textChange('failed_tenders', 'description', f, f.description, fixArceInvertedQuestion),
        ...textChange('failed_tenders', 'objectDescription', f, f.objectDescription, fixArceInvertedQuestion),
      ]),
      ...failureItems.flatMap((f) => itemsChange('failed_tenders', f, f.tenderItems)),
      ...tenders.flatMap((t) => textChange('global_tenders', 'title', global(t.tenderId), t.title, cleanTenderTitle)),
      ...tenderObjects.flatMap((t) => textChange('global_tenders', 'objectDescription', global(t.tenderId), t.objectDescription, fixArceInvertedQuestion)),
      ...tenderItems.flatMap((t) => itemsChange('global_tenders', global(t.tenderId), t.tenderItems)),
      ...niches.flatMap((n) => [
        ...textChange('niches', 'label', n, n.label, (label) => {
          const fixed = fixArceInvertedQuestion(label)
          return naturalizeLegacyItemsTitle(fixed) ?? fixed
        }),
        ...textChange('niches', 'objectDescription', n, n.objectDescription, fixArceInvertedQuestion),
      ]),
    ]
  })
}

async function apply(c: Change): Promise<void> {
  const data = c.field === 'tenderItems' ? { tenderItems: c.items } : { [c.field]: c.after }
  const companyId = c.companyId as string
  switch (c.table) {
    case 'global_tenders':
      await prisma.globalTender.update({ where: { tenderId: c.id }, data })
      return
    case 'opportunities':
      await prisma.opportunity.update({ where: { id: c.id, companyId }, data })
      return
    case 'failed_tenders':
      await prisma.failedTender.update({ where: { id: c.id, companyId }, data })
      return
    case 'niches':
      // Niches store no items; only label / objectDescription reach here.
      await prisma.niche.update({ where: { id: c.id, companyId }, data: { [c.field]: c.after } })
      return
  }
}

async function main(): Promise<void> {
  const changes = await collect()
  console.log(`[CLEAN-TITLES] ${APPLY ? 'APLICANDO' : 'PRUEBA (sin cambios; --apply para guardar)'}`)
  for (const c of changes.slice(0, SHOW)) {
    console.log(`  ${c.table}.${c.field} ${c.id}\n    antes:   ${JSON.stringify(c.before)}\n    después: ${JSON.stringify(c.after)}`)
  }
  if (changes.length > SHOW) console.log(`  … y ${changes.length - SHOW} más`)
  const counts = new Map<string, number>()
  for (const c of changes) counts.set(`${c.table}.${c.field}`, (counts.get(`${c.table}.${c.field}`) ?? 0) + 1)
  const summary = [...counts.entries()].map(([key, n]) => `${key}=${n}`).join(', ')
  console.log(`[CLEAN-TITLES] ${changes.length} cambio(s)${summary ? `: ${summary}` : ''}`)
  if (!APPLY || changes.length === 0) return

  for (const c of changes) await apply(c)
  console.log(`[CLEAN-TITLES] ${changes.length} valor(es) actualizado(s)`)
}

main()
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error)
    process.exitCode = 1
  })
  .finally(() => prisma.$disconnect())
