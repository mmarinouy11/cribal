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
  adjudicatedItems: AdjudicatedItem[]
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
function sliceDescItemBlocks(html: string): string[] {
  const starts: number[] = []
  const descRegex = /class="[^"]*\bdesc-item\b[^"]*"/gi
  let match: RegExpExecArray | null
  while ((match = descRegex.exec(html)) !== null) starts.push(match.index)
  return starts.map((start, i) =>
    html.slice(start, i + 1 < starts.length ? starts[i + 1] : html.length)
  )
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
    .replace(/^[íi]tem\s*N[ºo°]?\s*\d+\s*[-–—:]?\s*/i, '')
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
  const blocks = sliceDescItemBlocks(html)
  const sources: { heading: string; block: string }[] = []
  if (blocks.length > 0) {
    for (const block of blocks) {
      const h = block.match(/<(h3|h4)[^>]*>([\s\S]*?)<\/\1>/i)
      if (h) sources.push({ heading: h[2], block })
    }
  } else {
    const headingRegex = /<(h3|h4)[^>]*>([\s\S]*?)<\/\1>/gi
    let m: RegExpExecArray | null
    while ((m = headingRegex.exec(html)) !== null) sources.push({ heading: m[2], block: '' })
  }

  let counter = 0
  for (const { heading, block } of sources) {
    const headingText = stripTags(heading)
    // Only treat a block/heading as an item when it carries an article code; this
    // skips unrelated desc-item blocks (attachments, provider cards, etc.).
    const codeMatch = headingText.match(/C[óo]d\.?\s*Art[íi]culo\s*(\d+)/i)
    if (!codeMatch) continue

    counter += 1
    const numberMatch = headingText.match(/[íi]tem\s*N[ºo°]?\s*(\d+)/i)
    const itemNumber = numberMatch ? Number(numberMatch[1]) : counter
    const name = extractItemName(heading)

    // Real quantity from the "Cantidad:" label/value pair only. Absent → null.
    const quantityRaw = block ? extractLiPairs(block).get('cantidad') ?? '' : ''
    const quantity = quantityRaw.trim() || null
    const unit = quantity ? splitQuantityUnit(quantityRaw).unit : null

    items.push({ itemNumber, name: name || `Ítem ${itemNumber}`, articleCode: codeMatch[1], quantity, unit })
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

/** Read the provider name from `<h4 class="provider-name">Proveedor: <strong>NAME</strong></h4>`. */
function extractProviderName(block: string): string {
  const h4 = block.match(/<h4[^>]*class="[^"]*provider-name[^"]*"[^>]*>([\s\S]*?)<\/h4>/i)
  if (!h4) return ''
  const strong = h4[1].match(/<strong[^>]*>([\s\S]*?)<\/strong>/i)
  const raw = strong ? strong[1] : h4[1].replace(/proveedor\s*:?/i, '')
  return stripTags(raw)
}

/**
 * Read a `<ul class="list-inline">` where labels and values alternate as sibling
 * `<li>` elements — "<li>Cantidad:</li><li><strong>1,00 UNIDAD</strong></li>" —
 * into a label→value map. Labels are lowercased with the trailing colon stripped.
 */
function extractLiPairs(block: string): Map<string, string> {
  const ul = block.match(/<ul[^>]*class="[^"]*list-inline[^"]*"[^>]*>([\s\S]*?)<\/ul>/i)
  const scope = ul ? ul[1] : ''
  const cells = Array.from(scope.matchAll(/<li[^>]*>([\s\S]*?)<\/li>/gi)).map((m) =>
    stripTags(m[1])
  )
  const map = new Map<string, string>()
  for (let i = 0; i + 1 < cells.length; i += 2) {
    const label = cells[i].replace(/\s*:\s*$/, '').trim().toLowerCase()
    if (label) map.set(label, cells[i + 1].trim())
  }
  return map
}

function extractAdjudicatedItems(html: string, pageCurrency: string): AdjudicatedItem[] {
  const items: AdjudicatedItem[] = []

  // Each adjudicated item is a `<div class="desc-item">` block; slicing keeps
  // each block's own heading, provider and price together.
  const blocks = sliceDescItemBlocks(html)

  for (let i = 0; i < blocks.length; i++) {
    const block = blocks[i]

    // Heading: "<span class="buy-item-title-small">Ítem Nº 1</span> NAME <span
    // class="cod-art">(Cód. Artículo 13175)</span>". Strip the two spans to get
    // the clean item name.
    const h3 = block.match(/<h3[^>]*>([\s\S]*?)<\/h3>/i)
    const h3html = h3 ? h3[1] : ''
    const h3text = stripTags(h3html)
    const codeMatch = h3text.match(/C[óo]d\.?\s*Art[íi]culo\s*(\d+)/i)
    const numberMatch = h3text.match(/[íi]tem\s*N[ºo°]?\s*(\d+)/i)
    const name = extractItemName(h3html)

    // Provider: "<h4 class="provider-name">Proveedor: <strong>NAME</strong>
    // <span>(RUT 213453280018)</span></h4>".
    const providerH4 = block.match(
      /<h4[^>]*class="[^"]*provider-name[^"]*"[^>]*>([\s\S]*?)<\/h4>/i
    )
    const providerName = extractProviderName(block)
    const rutMatch = providerH4 ? stripTags(providerH4[1]).match(/RUT\s*(\d+)/i) : null

    const pairs = extractLiPairs(block)
    const quantityRaw = pairs.get('cantidad') ?? ''
    const unitPriceRaw = pairs.get('precio unitario sin impuestos') ?? ''
    const totalRaw =
      pairs.get('monto total con impuestos') ?? pairs.get('precio total con impuestos') ?? ''

    const { quantity, unit } = splitQuantityUnit(quantityRaw)

    // Currency from the amount's own prefix so mixed-currency pages don't corrupt
    // the statistics; fall back to the page currency only when absent.
    const currency =
      unitPriceRaw || totalRaw ? detectCurrency(unitPriceRaw || totalRaw) : pageCurrency

    items.push({
      itemNumber: numberMatch ? Number(numberMatch[1]) : i + 1,
      name: name || `Ítem ${i + 1}`,
      articleCode: codeMatch ? codeMatch[1] : null,
      providerName,
      providerRut: rutMatch ? rutMatch[1] : null,
      quantity,
      unit,
      unitPriceNoTax: unitPriceRaw ? parseUruguayanAmount(unitPriceRaw) : null,
      totalWithTax: totalRaw ? parseUruguayanAmount(totalRaw) : null,
      currency,
    })
  }

  return items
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
    adjudicatedItems: extractAdjudicatedItems(html, currency),
    actaUrl,
  }
}
