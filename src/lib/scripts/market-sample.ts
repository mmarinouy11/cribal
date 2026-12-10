import 'dotenv/config'
import Parser from 'rss-parser'
import type { Prisma } from '@prisma/client'
import { prisma } from '../db/prisma'
import { runUnscoped } from '../db/unscoped'
import { fetchArceHtml, delay } from '../scraper/fetch-arce'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseAdjudicationDetail, parseAwardLines, parseTenderDetail } from '../scraper/arce-parser'

/**
 * MKT0 diagnostic (read-only on the DB): what an opportunity's market analysis
 * would see, item by item.
 *
 *   npm run market:sample -- <opportunity id | arce|NNN | NNN> [--save-html <dir>]
 *
 * --save-html <dir> also writes the raw pages it fetches — the tender's call
 * view and detail page and every award page — as tender-<id>-llamado.html,
 * tender-<id>-detalle.html and award-<id>.html, so test fixtures can be taken
 * from real HTML.
 *
 * Prints
 *  1. the opportunity's tender items exactly as stored (Opportunity.tenderItems
 *     and the shared GlobalTender.tenderItems);
 *  2. the raw item blocks of the tender's own call view (/mostrar-llamado/1):
 *     every label/value pair ARCE shows, to see attributes we do not capture;
 *  3. up to 3 award (ADJ) detail pages that analyzeMarket would use — same feed
 *     URLs and order as market-intelligence.ts collectAdjudicationUrls — and for
 *     each the raw per-item adjudication blocks as text (headings, provider,
 *     every list-inline pair, any table rows), the currency/IVA labels near them,
 *     and what parseAdjudicationDetail extracted, for comparison.
 *
 * Network: ARCE only, through fetchArceHtml/arceFetch (honours ARCE_PROXY_URL),
 * paced like the analysis (300 ms between pages). Writes nothing.
 */

const ARCE = 'https://www.comprasestatales.gub.uy'
const DETAIL_BASE = `${ARCE}/consultas/detalle/id`
// Same as market-intelligence.ts RSS_BASE + the article-code feed pattern.
const RSS_BASE = `${ARCE}/consultas/rss/tipo-pub/ADJ`
const MAX_AWARDS = 3
const PACE_MS = 300

function articleFeedUrl(code: string): string {
  return `${RSS_BASE}/tipo-doc/C/tipo-fecha/PUB/filtro-cat/CAT/cod-articulo/${encodeURIComponent(code)}/tipo-orden/DESC`
}

function decode(text: string): string {
  return text
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCharCode(Number(n)))
    .replace(/&([a-z])(acute|tilde|uml);/gi, (_, c: string, k: string) =>
      `${c}${k === 'acute' ? '́' : k === 'tilde' ? '̃' : '̈'}`.normalize('NFC')
    )
}

function text(html: string): string {
  return decode(html.replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]*>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim()
}

function trim(value: string, max = 160): string {
  return value.length > max ? `${value.slice(0, max)}…` : value
}

/** One substring per `desc-item` block (same slicing as the parser). */
function descItemBlocks(html: string): string[] {
  const starts = [...html.matchAll(/class="[^"]*\bdesc-item\b[^"]*"/gi)].map((m) => m.index ?? 0)
  return starts.map((start, i) => html.slice(start, i + 1 < starts.length ? starts[i + 1] : html.length))
}

/** Every `<ul class="list-inline">` of a block as "label: value" pairs (all of them, not just the first). */
function allListPairs(block: string): string[][] {
  return [...block.matchAll(/<ul[^>]*class="[^"]*list-inline[^"]*"[^>]*>([\s\S]*?)<\/ul>/gi)].map((ul) =>
    [...ul[1].matchAll(/<li[^>]*>([\s\S]*?)<\/li>/gi)].map((li) => text(li[1])).filter(Boolean)
  )
}

function tableRows(block: string): string[] {
  return [...block.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)]
    .map((tr) => [...tr[1].matchAll(/<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/gi)].map((c) => text(c[1])).join(' | '))
    .filter((row) => row.replace(/[|\s]/g, '').length > 0)
}

const CURRENCY_IVA = /\bIVA\b|impuesto|moneda|U\$S|US\$|\bUSD\b|\bUYU\b|d[óo]lar|euro|€|\$\s?\d|unidad indexada|\bUI\b/i

/** Sentences near the block that mention currency or tax. */
function currencyIvaLabels(blockText: string): string[] {
  const parts = blockText.split(/(?<=[.:;])\s+|\s{2,}/)
  return [...new Set(parts.filter((p) => CURRENCY_IVA.test(p)).map((p) => trim(p.trim(), 140)))].slice(0, 12)
}

function printBlocks(html: string, indent = '    '): void {
  const blocks = descItemBlocks(html)
  if (blocks.length === 0) {
    console.log(`${indent}(sin bloques desc-item en la página)`)
    return
  }
  blocks.forEach((block, i) => {
    const heading = block.match(/<h[34][^>]*>([\s\S]*?)<\/h[34]>/i)
    const provider = block.match(/<h4[^>]*class="[^"]*provider-name[^"]*"[^>]*>([\s\S]*?)<\/h4>/i)
    console.log(`${indent}[bloque ${i + 1}] ${heading ? trim(text(heading[1])) : '(sin encabezado)'}`)
    if (provider) console.log(`${indent}  proveedor: ${trim(text(provider[1]))}`)
    allListPairs(block).forEach((cells, u) => {
      const pairs: string[] = []
      for (let c = 0; c < cells.length; c += 2) pairs.push(`${cells[c]} ${cells[c + 1] ?? ''}`.trim())
      console.log(`${indent}  list-inline #${u + 1}: ${pairs.map((p) => trim(p, 90)).join('  ‖  ')}`)
    })
    const rows = tableRows(block)
    if (rows.length > 0) {
      console.log(`${indent}  tabla (${rows.length} filas):`)
      for (const row of rows.slice(0, 15)) console.log(`${indent}    ${trim(row, 200)}`)
    }
    const other = text(
      block
        .replace(/^[^<>]*>/, '') // the block starts inside its own opening tag
        .replace(/<ul[^>]*list-inline[\s\S]*?<\/ul>/gi, ' ')
        .replace(/<h[34][\s\S]*?<\/h[34]>/gi, ' ')
    )
    if (other) console.log(`${indent}  otro texto: ${trim(other, 300)}`)
    const labels = currencyIvaLabels(text(block))
    if (labels.length > 0) console.log(`${indent}  moneda/IVA: ${labels.join('  ‖  ')}`)
  })
}

function bareTenderId(opp: { externalId: string | null; opportunityId: string }): string {
  return opp.externalId || opp.opportunityId.replace(/^arce\|/, '')
}

function storedItems(value: Prisma.JsonValue | null): Prisma.JsonValue[] {
  return Array.isArray(value) ? value : []
}

/** `--save-html <dir>`: where to write the raw pages (null when not asked). */
function saveDir(argv: string[]): string | null {
  const i = argv.indexOf('--save-html')
  if (i === -1) return null
  const dir = argv[i + 1]
  if (!dir || dir.startsWith('--')) throw new Error('--save-html necesita un directorio')
  return resolve(dir)
}

function saveHtml(dir: string | null, name: string, html: string): void {
  if (!dir) return
  mkdirSync(dir, { recursive: true })
  const path = join(dir, name)
  writeFileSync(path, html, 'utf8')
  console.log(`    (HTML guardado en ${path}, ${html.length} caracteres)`)
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2)
  const dir = saveDir(argv)
  const arg = argv.find((a, i) => !a.startsWith('--') && argv[i - 1] !== '--save-html')?.trim()
  if (!arg) {
    console.error('Uso: npm run market:sample -- <id de oportunidad | arce|NNN | NNN> [--save-html <dir>]')
    process.exitCode = 1
    return
  }

  // Diagnostic lookup across companies (read-only).
  const opp = await runUnscoped('market:sample diagnostic (read-only)', () =>
    prisma.opportunity.findFirst({
      where: { OR: [{ id: arg }, { opportunityId: arg }, { opportunityId: `arce|${arg}` }] },
      select: {
        id: true,
        companyId: true,
        opportunityId: true,
        externalId: true,
        title: true,
        status: true,
        tenderItems: true,
        marketAnalyzedAt: true,
      },
    })
  )
  if (!opp) {
    console.error(`[CRIBAL][MKT0] No encontré la oportunidad ${arg}`)
    process.exitCode = 1
    return
  }
  const tenderId = bareTenderId(opp)
  const global = await prisma.globalTender.findUnique({
    where: { tenderId },
    select: { tenderItems: true, articleCodes: true },
  })

  console.log(`\n=== Oportunidad ${opp.id} (${opp.opportunityId}) — empresa ${opp.companyId}`)
  console.log(`    ${opp.title}`)
  console.log(`    estado=${opp.status} mercado_analizado=${opp.marketAnalyzedAt?.toISOString() ?? 'nunca'}`)

  console.log('\n--- 1. Ítems guardados (Opportunity.tenderItems, tal cual):')
  console.log(JSON.stringify(opp.tenderItems, null, 2))
  console.log('\n--- 1b. Ítems compartidos (GlobalTender.tenderItems, tal cual):')
  console.log(global ? JSON.stringify({ articleCodes: global.articleCodes, tenderItems: global.tenderItems }, null, 2) : '(sin fila en global_tenders)')

  const items = storedItems(opp.tenderItems).length > 0 ? storedItems(opp.tenderItems) : storedItems(global?.tenderItems ?? null)
  const articleCodes = [
    ...new Set(
      items
        .map((i) => (i && typeof i === 'object' && !Array.isArray(i) ? i.articleCode : null))
        .filter((c): c is string => typeof c === 'string' && c.length > 0)
    ),
  ]

  console.log(`\n--- 2. Bloques de ítems del llamado en ARCE (${DETAIL_BASE}/${tenderId}/mostrar-llamado/1):`)
  const callHtml = await fetchArceHtml(`${DETAIL_BASE}/${tenderId}/mostrar-llamado/1`)
  if (callHtml) {
    saveHtml(dir, `tender-${tenderId}-llamado.html`, callHtml)
    printBlocks(callHtml)
    console.log('    Lo que extrae el parser (ítems con sus características):')
    for (const it of parseTenderDetail(callHtml).items) {
      console.log(
        `      ítem ${it.itemNumber} cod=${it.articleCode ?? '—'} "${trim(it.name, 60)}" cant=${it.quantity ?? '—'} moneda=${it.currency ?? '—'} características=${JSON.stringify(it.characteristics ?? {})}`
      )
    }
  } else console.log('    (ARCE no devolvió la página)')
  if (dir) {
    await delay(PACE_MS)
    const detailHtml = await fetchArceHtml(`${DETAIL_BASE}/${tenderId}`)
    if (detailHtml) saveHtml(dir, `tender-${tenderId}-detalle.html`, detailHtml)
  }

  console.log(`\n--- 3. Adjudicaciones que usaría el análisis (códigos: ${articleCodes.join(', ') || 'ninguno'})`)
  if (articleCodes.length === 0) {
    console.log('    Sin códigos de artículo: el análisis caería en la búsqueda por palabras clave (no se muestrea aquí).')
    return
  }

  // Same feeds and order as collectAdjudicationUrls; RSS fetched with arceFetch.
  const parser = new Parser()
  const leads: { tenderId: string; title: string; feedCode: string }[] = []
  const seen = new Set<string>()
  for (const code of articleCodes) {
    if (leads.length >= MAX_AWARDS) break
    await delay(PACE_MS)
    const xml = await fetchArceHtml(articleFeedUrl(code))
    if (!xml) {
      console.log(`    feed cod-articulo/${code}: sin respuesta`)
      continue
    }
    try {
      const feed = await parser.parseString(xml)
      console.log(`    feed cod-articulo/${code}: ${feed.items?.length ?? 0} adjudicaciones`)
      for (const item of feed.items ?? []) {
        const id = item.link?.match(/\/id\/(\d+)/)?.[1]
        if (!id || seen.has(id)) continue
        seen.add(id)
        leads.push({ tenderId: id, title: item.title ?? '', feedCode: code })
        if (leads.length >= MAX_AWARDS) break
      }
    } catch (error) {
      console.log(`    feed cod-articulo/${code}: no se pudo leer (${error instanceof Error ? error.message : String(error)})`)
    }
  }

  for (const lead of leads) {
    const url = `${DETAIL_BASE}/${lead.tenderId}`
    console.log(`\n  >>> Adjudicación ${lead.tenderId} (feed ${lead.feedCode}) ${url}`)
    console.log(`      ${trim(lead.title, 200)}`)
    await delay(PACE_MS)
    const html = await fetchArceHtml(url)
    if (!html) {
      console.log('      (ARCE no devolvió la página)')
      continue
    }
    saveHtml(dir, `award-${lead.tenderId}.html`, html)
    const pageText = text(html)
    const pageLabels = currencyIvaLabels(
      [/Monto Total de la Compra[^.]{0,80}/i, /Moneda[^.]{0,60}/i, /[^.]{0,60}\bIVA\b[^.]{0,60}/i]
        .map((re) => pageText.match(re)?.[0] ?? '')
        .join('  ')
    )
    if (pageLabels.length > 0) console.log(`      página moneda/IVA: ${pageLabels.join('  ‖  ')}`)
    console.log('      Bloques crudos:')
    printBlocks(html, '      ')
    const parsed = parseAdjudicationDetail(html)
    console.log(`      Lo que extrae parseAdjudicationDetail (resolución=${parsed.resolution ?? '—'}, total=${parsed.totalAmount ?? '—'} ${parsed.currency}, fecha=${parsed.purchaseDate?.toISOString().slice(0, 10) ?? '—'}):`)
    for (const it of parseAwardLines(html, parsed.currency)) {
      console.log(
        `        ítem ${it.itemNumber} cod=${it.articleCode ?? '—'} "${trim(it.name, 60)}" [${it.kind}] cant=${it.quantity ?? '—'} ${it.unit ?? ''} unit_sin_imp=${it.unitPriceNoTax ?? '—'} ${it.currency} prov=${trim(it.supplier.name, 40) || '—'} variación=${trim(it.variation ?? '—', 60)} características=${JSON.stringify(it.characteristics)}`
      )
    }
  }
  if (leads.length === 0) console.log('    Ningún feed devolvió adjudicaciones.')
}

main()
  .catch((error) => {
    console.error('[CRIBAL][MKT0] market:sample falló:', error)
    process.exitCode = 1
  })
  .finally(() => prisma.$disconnect())
