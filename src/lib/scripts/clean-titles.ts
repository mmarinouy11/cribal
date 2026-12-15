import 'dotenv/config'
import { prisma } from '../db/prisma'
import { runUnscoped } from '../db/unscoped'
import { cleanTenderTitle } from '../text/tender-title'

/**
 * Clean the stored feed texts of tenders: HTML entities ("&nbsp;"), runs of
 * spaces and a trailing "Publicado: dd/mm/yyyy hh:mmhs". Touches only rows
 * whose cleaned text differs: opportunities.title, opportunities.description
 * (the e-mails' pedido when there is no object) and global_tenders.title.
 *
 *   npm run tenders:clean-titles             dry run: "antes → después" and the count
 *   npm run tenders:clean-titles -- --apply  update the database
 */
const APPLY = process.argv.includes('--apply')
const SHOW = 50

interface Change {
  table: 'opportunities' | 'global_tenders'
  field: 'title' | 'description'
  id: string
  before: string
  after: string
}

function changed(table: Change['table'], field: Change['field'], id: string, value: string | null): Change[] {
  if (value === null) return []
  const after = cleanTenderTitle(value)
  return after !== value ? [{ table, field, id, before: value, after }] : []
}

async function main(): Promise<void> {
  const [opportunities, tenders] = await runUnscoped('tenders:clean-titles: feed texts of every company (maintenance script)', () =>
    Promise.all([
      prisma.opportunity.findMany({ select: { id: true, companyId: true, title: true, description: true } }),
      prisma.globalTender.findMany({ select: { tenderId: true, title: true } }),
    ])
  )
  const changes: Change[] = [
    ...opportunities.flatMap((o) => [...changed('opportunities', 'title', o.id, o.title), ...changed('opportunities', 'description', o.id, o.description)]),
    ...tenders.flatMap((t) => changed('global_tenders', 'title', t.tenderId, t.title)),
  ]
  console.log(`[CLEAN-TITLES] ${APPLY ? 'APLICANDO' : 'PRUEBA (sin cambios; --apply para guardar)'}`)
  for (const c of changes.slice(0, SHOW)) {
    console.log(`  ${c.table}.${c.field} ${c.id}\n    antes:   ${JSON.stringify(c.before)}\n    después: ${JSON.stringify(c.after)}`)
  }
  if (changes.length > SHOW) console.log(`  … y ${changes.length - SHOW} más`)
  const count = (table: Change['table'], field: Change['field']) => changes.filter((c) => c.table === table && c.field === field).length
  console.log(
    `[CLEAN-TITLES] ${changes.length} cambio(s): opportunities.title=${count('opportunities', 'title')}, opportunities.description=${count('opportunities', 'description')}, global_tenders.title=${count('global_tenders', 'title')}`
  )
  if (!APPLY || changes.length === 0) return

  const companyOf = new Map(opportunities.map((o) => [o.id, o.companyId]))
  for (const c of changes) {
    if (c.table === 'global_tenders') {
      await prisma.globalTender.update({ where: { tenderId: c.id }, data: { title: c.after } })
    } else {
      await prisma.opportunity.update({
        where: { id: c.id, companyId: companyOf.get(c.id) as string },
        data: { [c.field]: c.after },
      })
    }
  }
  console.log(`[CLEAN-TITLES] ${changes.length} fila(s) actualizada(s)`)
}

main()
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error)
    process.exitCode = 1
  })
  .finally(() => prisma.$disconnect())
