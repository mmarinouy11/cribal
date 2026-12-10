// Pure parsing functions for ARCE (comprasestatales.gub.uy) detail pages.
// No network calls here — only string/regex parsing on raw HTML. The HTML is
// consistent enough across tender types that regex extraction is reliable, and
// every function is defensive: on anything unexpected it returns null/empty
// rather than throwing.

const ARCE_BASE = 'https://www.comprasestatales.gub.uy'

export interface TenderItem {
  itemNumber: number
  name: string
  articleCode: string | null // e.g. "13175" from "(Cód. Artículo 13175)"
  quantity: string | null // e.g. "1,00 UNIDAD"
  unit: string | null
  /**
   * The item's "Características" table, label → value ("Potencia" → "18000 BTU
   * / H"). Absent in rows stored before MKT1 (old shape, still readable).
   */
  characteristics?: Record<string, string>
  /** Item currency from "Moneda: Pesos Uruguayos" → "UYU"; absent/null when not shown. */
  currency?: string | null
}

/**
 * What an award line is about. Only 'article' lines (a priced good/service of
 * the item) feed price references; labour charges ("Leyes Sociales", "Monto
 * Imponible LLSS"), hourly rates ("valor hora de trabajo") and unpriced lines
 * are shown but never averaged.
 */
export type AwardLineKind = 'article' | 'labour_charges' | 'hourly' | 'other'

/**
 * One awarded line of an adjudication page. An item can have several lines:
 * several suppliers, sub-items per site, sizes, or labour-charge lines in public
 * works — each is kept separately.
 */
export interface AwardLine {
  itemNumber: number
  articleCode: string | null
  name: string
  /** The item's "Características" table (label → value), from THAT item block. */
  characteristics: Record<string, string>
  /** "Variación": what the supplier offered (brand/model, technology, sub-item…). */
  variation: string | null
  /** "Régimen de preferencia", e.g. "MIPYMES (Mediana)". */
  mipyme: string | null
  supplier: { name: string; rut: string | null }
  quantity: number | null
  unit: string | null
  unitPriceNoTax: number | null
  totalWithTax: number | null
  currency: string
  kind: AwardLineKind
}

export interface TenderDetail {
  closingDate: Date | null // "Recepción de ofertas hasta"
  openingDate: Date | null // "Acto de Apertura"
  prorrogasDate: Date | null // "Prórrogas hasta el"
  clarificationsDate: Date | null // "Aclaraciones hasta el"
  publicationDate: Date | null // "Fecha Publicación"
  contactEmail: string | null
  contactPhone: string | null
  contactName: string | null
  pliegoUrl: string | null
  isElectronic: boolean
  items: TenderItem[]
}

export interface Participant {
  type: string // "RUT" | "CI"
  documentNumber: string
  name: string
}

export interface AdjudicatedItem {
  itemNumber: number
  name: string
  articleCode: string | null
  providerName: string
  providerRut: string | null
  quantity: number | null // e.g. 1.00 from "1,00 UNIDAD"
  unit: string | null // e.g. "UNIDAD", "HORA", "MENSUAL"
  unitPriceNoTax: number | null
  totalWithTax: number | null
  currency: string
}

export interface AdjudicationDetail {
  resolution: string | null // "Adjudicada totalmente" / "Adjudicada parcialmente"
  organismo: string | null // buying entity read from the page, e.g. "Unidad ejecutora"
  purchaseDate: Date | null
  totalAmount: number | null // parsed from "$ 644.160,00"
  currency: string // "UYU" or "USD"
  participants: Participant[]
  /** Legacy per-item view (one entry per priced line), kept for competitors. */
  adjudicatedItems: AdjudicatedItem[]
  /** Every awarded line, with characteristics, variation and kind (MKT1). */
  lines: AwardLine[]
  actaUrl: string | null
}

// ---------------------------------------------------------------------------
// Primitive helpers
// ---------------------------------------------------------------------------

function decodeEntities(str: string): string {
  return str
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&sol;/gi, '/')
    .replace(/&ordm;/gi, 'º')
    .replace(/&aacute;/gi, 'á')
    .replace(/&eacute;/gi, 'é')
    .replace(/&iacute;/gi, 'í')
    .replace(/&oacute;/gi, 'ó')
    .replace(/&uacute;/gi, 'ú')
    .replace(/&ntilde;/gi, 'ñ')
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCharCode(Number(code)))
}

function stripTags(html: string): string {
  return decodeEntities(html.replace(/<[^>]*>/g, ' '))
    .normalize('NFC')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * Detect the currency of an amount from its prefix. ARCE prints "$" for pesos,
 * "U$S" for dollars and "€"/"EUR" for euros. Mixing currencies would corrupt the
 * price statistics downstream, so we always read the prefix rather than assume
 * pesos. "U$S" contains "$", so dollars/euros are tested before the UYU default.
 */
function detectCurrency(text: string): string {
  if (/U\$S|US\$|USD|d[óo]lar/i.test(text)) return 'USD'
  if (/€|EUR|euro/i.test(text)) return 'EUR'
  return 'UYU'
}

/**
 * Read a value from ARCE's "<li>Label:</li><li><strong>VALUE</strong></li>"
 * layout. Tolerant of attributes, whitespace and a missing <strong>. Returns the
 * raw text (e.g. "$ 88.000,00", "22/05/2026") or null.
 */
function extractLabeledValue(html: string, label: string): string | null {
  const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const re = new RegExp(
    `${escaped}\\s*:?\\s*<\\/li>\\s*<li[^>]*>\\s*(?:<strong[^>]*>\\s*)?([^<]+)`,
    'i'
  )
  const match = html.match(re)
  return match ? decodeEntities(match[1]).trim() : null
}

/**
 * "$ 644.160,00" → 644160.00. Uruguayan format uses "." for thousands and ","
 * for decimals.
 */
export function parseUruguayanAmount(text: string): number | null {
  if (!text) return null

  // Prefer a value with explicit decimals: 644.160,00 or 88000,00
  const withDecimals = text.match(/(\d{1,3}(?:\.\d{3})*|\d+),(\d{1,2})/)
  if (withDecimals) {
    const normalized = `${withDecimals[1].replace(/\./g, '')}.${withDecimals[2]}`
    const value = Number(normalized)
    return Number.isNaN(value) ? null : value
  }

  // Fallback: grouped integer like 644.160
  const grouped = text.match(/\d{1,3}(?:\.\d{3})+/)
  if (grouped) {
    const value = Number(grouped[0].replace(/\./g, ''))
    return Number.isNaN(value) ? null : value
  }

  return null
}

/**
 * Parse a bare Uruguayan-formatted number: "1,00" → 1, "1.234,50" → 1234.5,
 * "10" → 10. Unlike parseUruguayanAmount this accepts plain integers with no
 * grouping (used for quantities like "10 UNIDAD").
 */
export function parseUruguayanNumber(text: string): number | null {
  if (!text) return null
  const t = text.trim()
  const withDecimals = t.match(/^(\d{1,3}(?:\.\d{3})*|\d+),(\d+)$/)
  if (withDecimals) {
    return Number(`${withDecimals[1].replace(/\./g, '')}.${withDecimals[2]}`)
  }
  const grouped = t.match(/^\d{1,3}(?:\.\d{3})+$/)
  if (grouped) return Number(grouped[0].replace(/\./g, ''))
  const plain = t.match(/^\d+$/)
  if (plain) return Number(plain[0])
  return null
}

/**
 * Split a quantity string like "1,00 UNIDAD" / "10 HORA" into its numeric value
 * and unit of measure (everything after the number).
 */
export function splitQuantityUnit(text: string): {
  quantity: number | null
  unit: string | null
} {
  if (!text) return { quantity: null, unit: null }
  const match = text.trim().match(/^([\d.]*\d(?:,\d+)?)\s+(.+)$/)
  if (!match) return { quantity: null, unit: text.trim() || null }
  return { quantity: parseUruguayanNumber(match[1]), unit: match[2].trim() || null }
}

/**
 * Format an item quantity for display: drop the decimals when the amount is a
 * whole number ("50,00 UNIDAD" → "50 UNIDAD") and keep them otherwise ("2,50 KG"
 * stays "2,50 KG"). Unparseable or null quantities are returned unchanged. Integer
 * amounts keep Uruguayan thousands grouping ("1.234 UNIDAD").
 */
export function formatItemQuantity(quantity: string | null): string | null {
  if (!quantity) return quantity
  const { quantity: value, unit } = splitQuantityUnit(quantity)
  if (value === null || !Number.isInteger(value)) return quantity
  const number = value.toLocaleString('es-UY')
  return unit ? `${number} ${unit}` : number
}

/** "27/08/2026 12:00hs" or "27/08/2026" → Date (local time). */
export function parseUruguayanDate(text: string): Date | null {
  if (!text) return null
  const match = text.match(/(\d{2})\/(\d{2})\/(\d{4})(?:[^\d]{0,4}(\d{1,2}):(\d{2}))?/)
  if (!match) return null

  const day = Number(match[1])
  const month = Number(match[2]) - 1
  const year = Number(match[3])
  const hour = match[4] ? Number(match[4]) : 0
  const minute = match[5] ? Number(match[5]) : 0

  const date = new Date(year, month, day, hour, minute)
  return Number.isNaN(date.getTime()) ? null : date
}

/** Find the first date appearing shortly after a label in the HTML. */
function findDateAfterLabel(html: string, label: string): Date | null {
  const text = stripTags(html)
  const idx = text.toLowerCase().indexOf(label.toLowerCase())
  if (idx === -1) return null
  const window = text.slice(idx + label.length, idx + label.length + 60)
  return parseUruguayanDate(window)
}

// ---------------------------------------------------------------------------
// Active tender detail
// ---------------------------------------------------------------------------

function extractPliegoUrl(html: string): string | null {
  // Pliego attachments can be PDF, ZIP (a PDF inside), or Word docs. Match any of
  // them under /Pliegos/, allowing an optional query string after the extension.
  const match = html.match(
    /href="([^"]*\/Pliegos\/[^"]+\.(?:pdf|zip|doc|docx)(?:\?[^"]*)?)"/i
  )
  if (!match) return null
  const href = decodeEntities(match[1])
  return href.startsWith('http') ? href : `${ARCE_BASE}${href.startsWith('/') ? '' : '/'}${href}`
}

function extractContact(html: string): {
  email: string | null
  phone: string | null
  name: string | null
} {
  const addressMatch = html.match(/<address[^>]*>([\s\S]*?)<\/address>/i)
  const scope = addressMatch ? addressMatch[1] : html
  const scopeText = stripTags(scope)

  const emailMatch = scopeText.match(/[\w.+-]+@[\w-]+\.[\w.-]+/)
  const email = emailMatch ? emailMatch[0] : null

  const phoneMatch = scopeText.match(/(?:tel[eé]fono|tel\.?)[:\s]*([\d\s()+-]{6,})/i)
  const phone = phoneMatch ? phoneMatch[1].trim() : null

  const nameMatch = scopeText.match(/(?:contacto|responsable)[:\s]*([^,.\n]{3,60})/i)
  const name = nameMatch ? nameMatch[1].trim() : null

  return { email, phone, name }
}

/**
 * Read the tender's object description from `<p class="buy-object">…</p>`, the
 * one-line summary of what is being bought. Returns null when absent.
 */
export function extractBuyObject(html: string): string | null {
  const match = html.match(/<p[^>]*class="[^"]*buy-object[^"]*"[^>]*>([\s\S]*?)<\/p>/i)
  if (!match) return null
  const text = stripTags(match[1])
  return text.length >= 3 ? text : null
}

/**
 * Slice the HTML into one substring per `<div class="desc-item">` block. The
 * divs nest, so we slice from each desc-item occurrence to the next (or to the
 * end) rather than trusting the closing `</div>`. Shared by the active-tender
 * and adjudication item parsers, which read the same ARCE markup.
 */
interface DescItemBlock {
  /** From the block's opening tag to the next block (or the end of the page). */
  slice: string
  /** Only the block's own element (null when its tags are unbalanced). */
  own: string | null
}

function descItemBlocks(html: string): DescItemBlock[] {
  const starts: number[] = []
  const descRegex = /class="[^"]*\bdesc-item\b[^"]*"/gi
  let match: RegExpExecArray | null
  while ((match = descRegex.exec(html)) !== null) {
    // Back up to the "<" of the element that carries the class.
    const lt = html.lastIndexOf('<', match.index)
    starts.push(lt >= 0 ? lt : match.index)
  }
  return starts.map((start, i) => {
    const next = i + 1 < starts.length ? starts[i + 1] : html.length
    const ownEnd = elementEnd(html, start)
    return {
      slice: html.slice(start, next),
      own: ownEnd !== null ? html.slice(start, Math.min(ownEnd, next)) : null,
    }
  })
}

/**
 * Index just after the closing tag of the element opening at `start` (div/li/
 * section…), counting nested tags of the same name; null when unbalanced.
 */
function elementEnd(html: string, start: number): number | null {
  const open = /^<([a-z0-9]+)/i.exec(html.slice(start, start + 20))
  if (!open) return null
  const tag = open[1].toLowerCase()
  const re = new RegExp(`<(/?)${tag}\\b[^>]*>`, 'gi')
  re.lastIndex = start
  let depth = 0
  let m: RegExpExecArray | null
  while ((m = re.exec(html)) !== null) {
    if (m[0].endsWith('/>')) continue
    depth += m[1] ? -1 : 1
    if (depth === 0) return m.index + m[0].length
  }
  return null
}

/** Label normalised for lookups: lower-case, no accents, no trailing colon. */
function normLabel(label: string): string {
  return label
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s*:\s*$/, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
}

/**
 * The "Características" table of an item block as label → value ("Potencia" →
 * "18000 BTU / H"). Reads two-column rows of the tables inside the block,
 * skipping header rows. Labels keep their original spelling.
 */
export function extractCharacteristics(block: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const table of block.matchAll(/<table[^>]*>([\s\S]*?)<\/table>/gi)) {
    for (const row of table[1].matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)) {
      const cells = Array.from(row[1].matchAll(/<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/gi)).map((c) => stripTags(c[1]))
      if (cells.length < 2) continue
      const [label, value] = cells
      if (!label || !value) continue
      if (/^caracter[ií]sticas?$/i.test(label) || /^valor(es)?$/i.test(value)) continue
      out[label] = value
    }
  }
  return out
}

/**
 * A "Características del Ítem Nº X" modal: ARCE renders each item's
 * characteristics table in a Bootstrap-style modal that is NOT inside the item
 * block, and on award pages its number does not follow the block's item number
 * (block "Ítem Nº 5" opens "Características del Ítem Nº 2"). The block is tied
 * to its modal by the element that opens it (data-target / data-bs-target /
 * href / aria-controls → the modal's id).
 */
interface CharacteristicsModal {
  id: string
  /** The "Ítem Nº X" of its title, when present. */
  titleNumber: number | null
  characteristics: Record<string, string>
}

const MODAL_TITLE_RE = /caracter[ií]sticas\s+del\s+[íi]tem\s*N(?:[ºo°]|ro\.?)?\s*(\d+)/i

/** Every element with an id that holds a characteristics table, by id. */
function characteristicsModals(html: string): Map<string, CharacteristicsModal> {
  const out = new Map<string, CharacteristicsModal>()
  for (const m of html.matchAll(/<([a-z][a-z0-9]*)\b[^>]*\bid\s*=\s*["']([^"']+)["'][^>]*>/gi)) {
    const start = m.index ?? 0
    // Cheap pre-check before measuring the element.
    if (!/caracter[ií]sticas/i.test(html.slice(start, start + 6000))) continue
    const end = elementEnd(html, start)
    if (end === null) continue
    const inner = html.slice(start, end)
    if (!/caracter[ií]sticas/i.test(stripTags(inner))) continue
    const characteristics = extractCharacteristics(inner)
    if (Object.keys(characteristics).length === 0) continue
    const title = stripTags(inner).match(MODAL_TITLE_RE)
    out.set(m[2], { id: m[2], titleNumber: title ? Number(title[1]) : null, characteristics })
  }
  return out
}

/** Ids referenced by openers in `html` (data-target, data-bs-target, href="#…", aria-controls, data-modal). */
function referencedIds(html: string): string[] {
  const ids: string[] = []
  const re = /\b(?:data-(?:bs-)?target|href|aria-controls|data-modal|data-id)\s*=\s*["']#?([A-Za-z][\w:.-]*)["']/gi
  for (const m of html.matchAll(re)) ids.push(m[1])
  return ids
}

/**
 * The characteristics of each item block, in order:
 *  1. the modal its opener points to (any page);
 *  2. on tender pages only, the modal titled with the same item number — and
 *     only when the page's modal numbers are unique and all belong to items;
 *  3. a characteristics table inside the block's own element that is not a
 *     modal of another item.
 * Otherwise {}: a table is never attached to the wrong item.
 */
function blockCharacteristics(
  html: string,
  blocks: { block: DescItemBlock; itemNumber: number | null }[],
  page: 'tender' | 'award'
): Record<string, string>[] {
  const modals = characteristicsModals(html)
  const numbered = [...modals.values()].filter((m) => m.titleNumber !== null)
  const itemNumbers = new Set(blocks.map((b) => b.itemNumber).filter((n): n is number => n !== null))
  const titleNumbers = numbered.map((m) => m.titleNumber as number)
  const numbersConsistent =
    page === 'tender' &&
    numbered.length > 0 &&
    new Set(titleNumbers).size === titleNumbers.length &&
    titleNumbers.every((n) => itemNumbers.has(n))

  return blocks.map(({ block, itemNumber }) => {
    for (const id of referencedIds(block.slice)) {
      const modal = modals.get(id)
      if (modal) return modal.characteristics
    }
    if (numbersConsistent && itemNumber !== null) {
      const modal = numbered.find((m) => m.titleNumber === itemNumber)
      if (modal) return modal.characteristics
    }
    const own = block.own ?? ''
    if (own && !MODAL_TITLE_RE.test(stripTags(own))) return extractCharacteristics(own)
    return {}
  })
}

/** Every label/value pair of every `<ul class="list-inline">`, in document order. */
function extractAllLiPairs(block: string): { label: string; value: string; index: number }[] {
  const pairs: { label: string; value: string; index: number }[] = []
  for (const ul of block.matchAll(/<ul[^>]*class="[^"]*list-inline[^"]*"[^>]*>([\s\S]*?)<\/ul>/gi)) {
    const cells = Array.from(ul[1].matchAll(/<li[^>]*>([\s\S]*?)<\/li>/gi)).map((m) => stripTags(m[1]))
    for (let i = 0; i + 1 < cells.length; i += 2) {
      const label = normLabel(cells[i])
      if (label) pairs.push({ label, value: cells[i + 1].trim(), index: ul.index ?? 0 })
    }
  }
  return pairs
}

/** "Pesos Uruguayos" → "UYU", "Dólares Americanos" → "USD", "Euros" → "EUR", "Unidades Indexadas" → "UI". */
export function currencyFromName(name: string): string | null {
  const n = normLabel(name)
  if (!n) return null
  if (/peso/.test(n)) return 'UYU'
  if (/dolar|u\$s|usd/.test(n)) return 'USD'
  if (/euro/.test(n)) return 'EUR'
  if (/indexad|\bui\b/.test(n)) return 'UI'
  if (/reajustab|\bur\b/.test(n)) return 'UR'
  return null
}

/**
 * Read the clean article name from an item heading's inner HTML. ARCE wraps the
 * item number in `<span class="buy-item-title-small">Ítem Nº N</span>` and the
 * code in `<span class="cod-art">(Cód. Artículo N)</span>`; removing both spans
 * leaves just the name. The text fallbacks drop a leading "Ítem Nº N" prefix and
 * any trailing "(Cód. Artículo N)" for headings that don't use those spans.
 */
function extractItemName(headingHtml: string): string {
  const withoutSpans = headingHtml
    .replace(/<span[^>]*buy-item-title-small[^>]*>[\s\S]*?<\/span>/i, ' ')
    .replace(/<span[^>]*cod-art[^>]*>[\s\S]*?<\/span>/i, ' ')
  return stripTags(withoutSpans)
    .replace(/^[íi]tem\s*N(?:[ºo°]|ro\.?)?\s*\d+\s*[-–—:]?\s*/i, '')
    .split(/\(?\s*C[óo]d\.?\s*Art[íi]culo/i)[0]
    .replace(/[-–—:]\s*$/, '')
    .trim()
}

/**
 * Parse the item list of an active (non-adjudicated) tender detail page. Each
 * item is a `<div class="desc-item">` block with a heading (number + name + code)
 * and a `<ul class="list-inline">` whose "Cantidad:" entry holds the REAL
 * quantity ("500,00 UNIDAD"). The previous version inferred the quantity from the
 * heading, which read the item number plus the first word of the name ("1 PAPEL")
 * — never the real amount. When a block carries no "Cantidad:" value we return
 * null so the UI shows "—" rather than a fabricated figure.
 */
function extractTenderItems(html: string): TenderItem[] {
  const items: TenderItem[] = []

  // Primary: one entry per desc-item block (its heading + its own list-inline).
  // Fallback: no desc-item wrappers — scan item headings directly, leaving the
  // quantity null (there is no reliable block to read "Cantidad:" from).
  const blocks = descItemBlocks(html)
  const sources: { heading: string; block: string; desc: DescItemBlock | null }[] = []
  if (blocks.length > 0) {
    for (const desc of blocks) {
      const block = desc.own ?? desc.slice
      const h = block.match(/<(h3|h4)[^>]*>([\s\S]*?)<\/\1>/i)
      if (h) sources.push({ heading: h[2], block, desc })
    }
  } else {
    const headingRegex = /<(h3|h4)[^>]*>([\s\S]*?)<\/\1>/gi
    let m: RegExpExecArray | null
    while ((m = headingRegex.exec(html)) !== null) sources.push({ heading: m[2], block: '', desc: null })
  }
  // Characteristics live in modals outside the blocks (see blockCharacteristics).
  const itemNumberOf = (heading: string): number | null => {
    const n = stripTags(heading).match(/[íi]tem\s*N(?:[ºo°]|ro\.?)?\s*(\d+)/i)
    return n ? Number(n[1]) : null
  }
  const withDesc = sources.filter((src): src is typeof src & { desc: DescItemBlock } => src.desc !== null)
  const chars = blockCharacteristics(
    html,
    withDesc.map((src) => ({ block: src.desc, itemNumber: itemNumberOf(src.heading) })),
    'tender'
  )
  const charsBySource = new Map<(typeof sources)[number], Record<string, string>>(
    withDesc.map((src, i) => [src, chars[i]])
  )

  let counter = 0
  for (const source of sources) {
    const { heading, block } = source
    const headingText = stripTags(heading)
    // Only treat a block/heading as an item when it carries an article code; this
    // skips unrelated desc-item blocks (attachments, provider cards, etc.).
    const codeMatch = headingText.match(/C[óo]d\.?\s*Art[íi]culo\s*(\d+)/i)
    if (!codeMatch) continue

    counter += 1
    const itemNumber = itemNumberOf(heading) ?? counter
    const name = extractItemName(heading)

    // Real quantity from the "Cantidad:" label/value pair only (any of the
    // block's lists). Absent → null.
    const pairs = block ? extractAllLiPairs(block) : []
    const quantityRaw = pairs.find((p) => p.label === 'cantidad')?.value ?? ''
    const quantity = quantityRaw.trim() || null
    const unit = quantity ? splitQuantityUnit(quantityRaw).unit : null
    const moneda = pairs.find((p) => p.label === 'moneda')?.value ?? ''

    items.push({
      itemNumber,
      name: name || `Ítem ${itemNumber}`,
      articleCode: codeMatch[1],
      quantity,
      unit,
      characteristics: charsBySource.get(source) ?? {},
      currency: currencyFromName(moneda),
    })
  }

  return items
}

export function parseTenderDetail(html: string): TenderDetail {
  const contact = extractContact(html)
  return {
    closingDate: findDateAfterLabel(html, 'Recepción de ofertas hasta'),
    openingDate: findDateAfterLabel(html, 'Acto de Apertura'),
    prorrogasDate: findDateAfterLabel(html, 'Prórrogas hasta'),
    clarificationsDate: findDateAfterLabel(html, 'Aclaraciones hasta'),
    publicationDate: findDateAfterLabel(html, 'Fecha Publicación'),
    contactEmail: contact.email,
    contactPhone: contact.phone,
    contactName: contact.name,
    pliegoUrl: extractPliegoUrl(html),
    isElectronic: /apertura\s+electr[óo]nica/i.test(stripTags(html)),
    items: extractTenderItems(html),
  }
}

// ---------------------------------------------------------------------------
// Adjudication detail
// ---------------------------------------------------------------------------

export function isAdjudication(html: string): boolean {
  return adjudicationState(html) !== null
}

// Resolution states ARCE shows once a call is resolved, for ANY procedure type
// (Licitación, Concurso de Precios, Compra Directa…). Ordered from the most to
// the least specific; the first match names the state. Phrase/label forms only
// ("declarada desierta", "Resolución: Sin efecto"…) so an open call whose text
// merely mentions the words is not caught.
const LABEL = String.raw`(?:resoluci[oó]n|estado(?:\s+de\s+la\s+compra)?)\s*:?\s*`
const ADJUDICATION_STATES: { label: string | ((m: RegExpMatchArray) => string); pattern: RegExp }[] = [
  {
    label: (m) => `Adjudicada ${m[1].toLowerCase()}`,
    pattern: /adjudicad[oa]\s+(totalmente|parcialmente)/i,
  },
  { label: 'Desierta', pattern: new RegExp(String.raw`(?:declarad[oa]|result[oó]|qued[oó])\s+desiert[oa]|${LABEL}desiert[oa]`, 'i') },
  { label: 'Sin efecto', pattern: new RegExp(String.raw`(?:dejad[oa]|declarad[oa]|qued[oó])\s+sin\s+efecto|${LABEL}sin\s+efecto`, 'i') },
  { label: 'Ofertas rechazadas', pattern: /(?:todas\s+las\s+)?ofertas\s+(?:fueron\s+)?rechazadas/i },
  { label: 'Rechazada', pattern: new RegExp(String.raw`${LABEL}rechazad[oa]`, 'i') },
  {
    label: (m) => `${m[1][0].toUpperCase()}${m[1].slice(1).toLowerCase().replace(/o$/, 'a')}`,
    pattern: new RegExp(
      String.raw`(?:${LABEL}|(?:llamado|compra|licitaci[oó]n|procedimiento|concurso)\s+)(anulad[oa]|revocad[oa]|cancelad[oa])`,
      'i'
    ),
  },
  { label: 'Adjudicada', pattern: /adjudicad[oa]|[íi]tems?\s+adjudicados/i },
]

/**
 * The resolution state shown on an ARCE detail page — "Adjudicada parcialmente",
 * "Desierta", "Sin efecto", "Ofertas rechazadas", "Anulada"… — or null when the
 * page shows none (the call is not resolved). Any state means the call no
 * longer accepts offers.
 */
export function adjudicationState(html: string): string | null {
  const text = stripTags(html)
  for (const state of ADJUDICATION_STATES) {
    const m = text.match(state.pattern)
    if (m) return typeof state.label === 'string' ? state.label : state.label(m)
  }
  return null
}

/**
 * Read the buying entity from an adjudication page. ARCE renders it inside the
 * page heading as `<h2>… <span class="small">ORGANISMO</span></h2>`. Best-effort
 * and defensive: returns null when the span is absent so callers can fall back to
 * the feed title instead of picking up page-footer text.
 */
function extractOrganismo(html: string): string | null {
  const h2Match = html.match(/<h2[^>]*>([\s\S]*?)<\/h2>/i)
  if (!h2Match) return null
  const spanMatch = h2Match[1].match(
    /<span[^>]*class="[^"]*\bsmall\b[^"]*"[^>]*>([\s\S]*?)<\/span>/i
  )
  if (!spanMatch) return null
  const value = stripTags(spanMatch[1])
  return value.length >= 3 ? value.slice(0, 100) : null
}

function extractParticipants(html: string): Participant[] {
  const participants: Participant[] = []
  // Locate the "Proveedores participantes" table and read its rows.
  const idx = html.toLowerCase().indexOf('proveedores participantes')
  if (idx === -1) return participants

  const after = html.slice(idx)
  const tableMatch = after.match(/<table[\s\S]*?<\/table>/i)
  if (!tableMatch) return participants

  const rowRegex = /<tr[^>]*>([\s\S]*?)<\/tr>/gi
  let row: RegExpExecArray | null
  while ((row = rowRegex.exec(tableMatch[0])) !== null) {
    const cells = Array.from(row[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)).map((c) =>
      stripTags(c[1])
    )
    if (cells.length < 2) continue
    const typeMatch = cells.join(' ').match(/\b(RUT|CI)\b/i)
    const docMatch = cells.join(' ').match(/\b(\d{6,})\b/)
    participants.push({
      type: typeMatch ? typeMatch[1].toUpperCase() : 'RUT',
      documentNumber: docMatch ? docMatch[1] : '',
      name: cells[cells.length - 1] || cells[0],
    })
  }

  return participants
}

const LABOUR_RE = /leyes\s+sociales|monto\s+imponible|\bllss\b|aportes?\s+(?:al\s+)?bps/i
const HOURLY_RE = /(?:valor|costo|precio)\s+(?:de\s+(?:la\s+)?)?hora/i

/** What an award line is about (see AwardLineKind). */
export function awardLineKind(line: { variation: string | null; name: string; unitPriceNoTax: number | null }): AwardLineKind {
  const text = `${line.variation ?? ''} ${line.name}`
  if (LABOUR_RE.test(text)) return 'labour_charges'
  if (HOURLY_RE.test(line.variation ?? '')) return 'hourly'
  if (line.unitPriceNoTax === null) return 'other'
  return 'article'
}

/** Provider headings ("Proveedor: NAME (RUT n)") of a block, with positions. */
function providerHeadings(block: string): { index: number; name: string; rut: string | null }[] {
  return Array.from(block.matchAll(/<h4[^>]*class="[^"]*provider-name[^"]*"[^>]*>([\s\S]*?)<\/h4>/gi)).map((m) => {
    const strong = m[1].match(/<strong[^>]*>([\s\S]*?)<\/strong>/i)
    const name = stripTags(strong ? strong[1] : m[1].replace(/proveedor\s*:?/i, ''))
    const rut = stripTags(m[1]).match(/RUT\s*(\d+)/i)
    return { index: m.index ?? 0, name, rut: rut ? rut[1] : null }
  })
}

const PRICE_LABEL = 'precio unitario sin impuestos'
const TOTAL_LABELS = ['monto total con impuestos', 'precio total con impuestos']
// Labels that, when seen again, start a new line of the same supplier.
const LINE_LABELS = new Set(['cantidad', PRICE_LABEL, ...TOTAL_LABELS, 'variacion'])

/**
 * Every awarded line of an adjudication page. Each item block (`desc-item`) is
 * read whole: its heading (number, name, code), its "Características" table,
 * provider headings and ALL label/value lists in order — "Variación",
 * "Régimen de preferencia", then "Cantidad" / prices. A new line starts at each
 * provider heading and whenever a line label repeats, so several suppliers,
 * sub-items or sizes of one item stay separate.
 */
export function parseAwardLines(html: string, pageCurrency = 'UYU'): AwardLine[] {
  const lines: AwardLine[] = []
  const blocks = descItemBlocks(html)
  const numberOf = (desc: DescItemBlock): number | null => {
    const h = (desc.own ?? desc.slice).match(/<h3[^>]*>([\s\S]*?)<\/h3>/i)
    const n = h ? stripTags(h[1]).match(/[íi]tem\s*N(?:[ºo°]|ro\.?)?\s*(\d+)/i) : null
    return n ? Number(n[1]) : null
  }
  // Linked through each block's opener only: on award pages the modal numbers
  // do not follow the item numbers.
  const charsPerBlock = blockCharacteristics(
    html,
    blocks.map((desc) => ({ block: desc, itemNumber: numberOf(desc) })),
    'award'
  )
  blocks.forEach((desc, i) => {
    const block = desc.own ?? desc.slice
    const h3 = block.match(/<h3[^>]*>([\s\S]*?)<\/h3>/i)
    const h3html = h3 ? h3[1] : ''
    const h3text = stripTags(h3html)
    const codeMatch = h3text.match(/C[óo]d\.?\s*Art[íi]culo\s*(\d+)/i)
    const numberMatch = h3text.match(/[íi]tem\s*N(?:[ºo°]|ro\.?)?\s*(\d+)/i)
    const itemNumber = numberMatch ? Number(numberMatch[1]) : i + 1
    const name = extractItemName(h3html) || `Ítem ${itemNumber}`
    const articleCode = codeMatch ? codeMatch[1] : null
    const characteristics = charsPerBlock[i]

    const providers = providerHeadings(block)
    type Event = { index: number; provider?: { name: string; rut: string | null }; label?: string; value?: string }
    const events: Event[] = [
      ...providers.map((p) => ({ index: p.index, provider: { name: p.name, rut: p.rut } })),
      ...extractAllLiPairs(block).map((p) => ({ index: p.index, label: p.label, value: p.value })),
    ].sort((a, b) => a.index - b.index)

    let supplier = providers[0] ? { name: providers[0].name, rut: providers[0].rut } : { name: '', rut: null }
    let mipyme: string | null = null
    let draft = new Map<string, string>()

    const emit = () => {
      const quantityRaw = draft.get('cantidad') ?? ''
      const priceRaw = draft.get(PRICE_LABEL) ?? ''
      const totalRaw = TOTAL_LABELS.map((l) => draft.get(l)).find(Boolean) ?? ''
      if (!quantityRaw && !priceRaw && !totalRaw) return false
      const { quantity, unit } = splitQuantityUnit(quantityRaw)
      const unitPriceNoTax = priceRaw ? parseUruguayanAmount(priceRaw) : null
      const variation = draft.get('variacion') || null
      lines.push({
        itemNumber,
        articleCode,
        name,
        characteristics,
        variation,
        mipyme,
        supplier,
        quantity,
        unit,
        unitPriceNoTax,
        totalWithTax: totalRaw ? parseUruguayanAmount(totalRaw) : null,
        // Currency from the amount's own prefix; the page currency otherwise.
        currency: priceRaw || totalRaw ? detectCurrency(priceRaw || totalRaw) : pageCurrency,
        kind: awardLineKind({ variation, name, unitPriceNoTax }),
      })
      return true
    }

    for (const ev of events) {
      if (ev.provider) {
        // A new supplier closes the previous line (an unpriced draft, e.g. a
        // "Variación" printed before the heading, carries over).
        if (emit()) draft = new Map()
        supplier = ev.provider
        mipyme = null
        continue
      }
      const label = ev.label ?? ''
      const value = ev.value ?? ''
      if (label.startsWith('regimen de preferencia')) {
        mipyme = value || null
        continue
      }
      if (LINE_LABELS.has(label) && draft.has(label)) {
        if (emit()) draft = new Map()
        else draft.delete(label)
      }
      draft.set(label, value)
    }
    emit()
  })
  return lines
}

/** Legacy per-item view: one entry per priced line (competitor map, summary). */
function adjudicatedItemsFromLines(lines: AwardLine[]): AdjudicatedItem[] {
  return lines.map((line) => ({
    itemNumber: line.itemNumber,
    name: line.name,
    articleCode: line.articleCode,
    providerName: line.supplier.name,
    providerRut: line.supplier.rut,
    quantity: line.quantity,
    unit: line.unit,
    unitPriceNoTax: line.kind === 'article' ? line.unitPriceNoTax : null,
    totalWithTax: line.totalWithTax,
    currency: line.currency,
  }))
}

/**
 * Read the purchase date from the left summary column. ARCE uses the same
 * label/value sibling-`<li>` pattern as the items, labelled "Fecha de Compra"
 * (some adjudications show "Fecha Resolución" instead). Falls back to a whole-page
 * label scan.
 */
function extractPurchaseDate(html: string): Date | null {
  const labels = ['Fecha de Compra', 'Fecha Resolución', 'Fecha de la compra']
  for (const label of labels) {
    const raw = extractLabeledValue(html, label)
    const date = raw ? parseUruguayanDate(raw) : null
    if (date) return date
  }
  for (const label of labels) {
    const date = findDateAfterLabel(html, label)
    if (date) return date
  }
  return null
}

export function parseAdjudicationDetail(html: string): AdjudicationDetail {
  const text = stripTags(html)

  const resolutionMatch = text.match(/Adjudicada\s+(totalmente|parcialmente)/i)
  const resolution = resolutionMatch ? `Adjudicada ${resolutionMatch[1].toLowerCase()}` : null

  // Total amount is labelled "Monto Total de la Compra:". Read the currency from
  // its own prefix; only fall back to a whole-page scan when the label is absent.
  const totalRaw = extractLabeledValue(html, 'Monto Total de la Compra')
  const totalAmount = totalRaw ? parseUruguayanAmount(totalRaw) : parseUruguayanAmount(text)
  const currency = totalRaw ? detectCurrency(totalRaw) : detectCurrency(text)

  const lines = parseAwardLines(html, currency)

  const actaMatch = html.match(/href="([^"]*\.pdf)"[^>]*>[^<]*acta/i)
  const actaUrl = actaMatch
    ? actaMatch[1].startsWith('http')
      ? actaMatch[1]
      : `${ARCE_BASE}${actaMatch[1].startsWith('/') ? '' : '/'}${actaMatch[1]}`
    : null

  return {
    resolution,
    organismo: extractOrganismo(html),
    purchaseDate: extractPurchaseDate(html),
    totalAmount,
    currency,
    participants: extractParticipants(html),
    adjudicatedItems: adjudicatedItemsFromLines(lines),
    lines,
    actaUrl,
  }
}
