import { truncate } from '../format'
import { isGenericText } from '../pipeline/generic-text'

// Fields needed to render an opportunity's headline. The raw `title` is the call
// name (e.g. "Concurso de Precios 79/2026 - Ministerio…") which says nothing about
// what is being tendered; these helpers surface the real object instead.
interface OpportunityLabelFields {
  title: string
  organismo: string | null
  tenderType: string | null
  description: string | null
  objectDescription: string | null
}

/** Extract a call number like "79/2026" from the raw title. */
function extractCallNumber(title: string): string | null {
  const match = title.match(/\b(\d{1,6}\/\d{4})\b/)
  return match ? match[1] : null
}

/** Lowercase, accent-stripped copy for tolerant comparisons. */
function foldAccents(value: string): string {
  return value.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase()
}

/**
 * The procedure type to display. Prefers the stored `tenderType`; when it is
 * missing or the catch-all "Otro", falls back to matching a known procedure type
 * in the raw title (the only place the type lives — `global_tenders` has no type
 * column). Accent-insensitive, so an unaccented uppercase title still resolves.
 * Returns null when no type can be determined.
 */
function resolveTenderType(tenderType: string | null, title: string): string | null {
  const stored = tenderType?.trim()
  if (stored && foldAccents(stored) !== 'otro') return stored
  const haystack = foldAccents(title)
  for (const type of PROCEDURE_TYPES) {
    if (haystack.includes(foldAccents(type))) return type
  }
  return null
}

/**
 * The real object of the tender: the buy-object one-liner when available, else the
 * first chars of the description, else the raw title. Mostly-uppercase text is
 * lowered to sentence case (display only — the stored value is untouched), the same
 * normalization the lists use. Truncated to `maxLength`.
 */
export function opportunityObjeto(opp: OpportunityLabelFields, maxLength = 80): string {
  const objeto = opp.objectDescription?.trim() || opp.description?.trim() || opp.title.trim()
  return truncate(normalizeCase(objeto), maxLength)
}

/**
 * Secondary line "Organismo · Tipo Número" (e.g. "Ministerio del Interior ·
 * Concurso de Precios 79/2026"). With `shortType`, only the first word of the
 * tender type is used ("Concurso 79/2026").
 */
export function opportunitySubtitle(
  opp: OpportunityLabelFields,
  options: { shortType?: boolean } = {}
): string {
  const number = extractCallNumber(opp.title)
  const resolvedType = resolveTenderType(opp.tenderType, opp.title)
  const type = resolvedType
    ? options.shortType
      ? resolvedType.split(/\s+/)[0]
      : resolvedType
    : ''
  const call = [type, number].filter(Boolean).join(' ')
  return [opp.organismo?.trim(), call].filter(Boolean).join(' · ')
}

/**
 * The call label without the organismo: "Concurso 79/2026" (shortType) or
 * "Concurso de Precios 79/2026". Used as a secondary line next to the pedido when
 * the organismo lives in its own column, so it is not duplicated.
 */
export function opportunityCallLabel(
  opp: Pick<OpportunityLabelFields, 'title' | 'tenderType'>,
  options: { shortType?: boolean } = {}
): string {
  const number = extractCallNumber(opp.title)
  const resolvedType = resolveTenderType(opp.tenderType, opp.title)
  const type = resolvedType
    ? options.shortType
      ? resolvedType.split(/\s+/)[0]
      : resolvedType
    : ''
  return [type, number].filter(Boolean).join(' ')
}

// ---------------------------------------------------------------------------
// "Pedido": what is actually being requested (never the organismo)
// ---------------------------------------------------------------------------

export interface PedidoFields {
  title: string
  organismo: string | null
  description: string | null
  objectDescription: string | null
}

export interface PedidoResult {
  /** Display text, cleaned and truncated. */
  text: string
  /** Full cleaned text (no truncation), for a title/tooltip attribute. */
  full: string
  /** "items" when derived from the tender's item names, "text" otherwise. */
  kind: 'items' | 'text'
}

const PEDIDO_MAX_CHARS = 120
const PEDIDO_MAX_ITEMS = 4

// Procedure types that prefix a raw call title; stripped from the pedido.
const PROCEDURE_TYPES = [
  'Compra Directa Ampliada',
  'Compra Directa',
  'Licitación Pública',
  'Licitación Abreviada',
  'Concurso de Precios',
  'Compra por Excepción',
  'Convenio Marco',
  'Pregón',
  'Remate',
  'Arrendamiento de Obra',
  'Llamado a Expresiones de Interés',
]

// Accent-tolerant character classes so a prefix matches with or without accents
// and in any case (titles are often full uppercase, sometimes unaccented).
const ACCENT_CLASS: Record<string, string> = {
  a: '[aá]',
  á: '[aá]',
  e: '[eé]',
  é: '[eé]',
  i: '[ií]',
  í: '[ií]',
  o: '[oó]',
  ó: '[oó]',
  u: '[uúü]',
  ú: '[uúü]',
  ü: '[uúü]',
  n: '[nñ]',
  ñ: '[nñ]',
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** Accent- and case-insensitive regex source for a literal Spanish phrase. */
function accentInsensitiveSource(phrase: string): string {
  return [...phrase]
    .map((ch) => {
      if (ch === ' ') return '\\s+'
      const cls = ACCENT_CLASS[ch.toLowerCase()]
      return cls ?? escapeRegExp(ch)
    })
    .join('')
}

// e.g. "Compra Directa 152/2026 - ", "Licitación Abreviada N° 12/2026:"
const PROCEDURE_PREFIX_RE = new RegExp(
  `^\\s*(?:${PROCEDURE_TYPES.map(accentInsensitiveSource).join('|')})\\s*` +
    `(?:n[°ºo]\\.?\\s*)?\\d{1,6}\\/\\d{4}\\s*[-:–—]\\s*`,
  'i'
)

function collapseWhitespace(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}

function stripProcedurePrefix(text: string): string {
  return text.replace(PROCEDURE_PREFIX_RE, '')
}

// A leading internal expediente code: 1–3 letters + number / 2-or-4-digit year +
// a dash, e.g. "E 679/26- ", "E 12/2026 - ". Distinct from a procedure prefix
// (which carries a type word), so it is stripped separately.
const EXPEDIENTE_PREFIX_RE = /^\s*[A-Za-z]{1,3}\s*\d{1,6}\/\d{2}(?:\d{2})?\s*[-:–—]\s*/
const MIN_REMAINDER_CHARS = 15

/**
 * Strip a leading expediente code. Conservative: only when a meaningful remainder
 * is left (>= ~15 chars), so a title that is essentially just the code — where the
 * "code" is actually the whole object — is left untouched.
 */
function stripExpedientePrefix(text: string): string {
  const stripped = text.replace(EXPEDIENTE_PREFIX_RE, '').trim()
  return stripped.length >= MIN_REMAINDER_CHARS ? stripped : text
}

/** Strip a leading organismo name (plus a trailing separator) from the text. */
function stripOrganismoPrefix(text: string, organismo: string | null): string {
  const org = organismo?.trim()
  if (!org || org.length < 3) return text
  if (text.toLowerCase().startsWith(org.toLowerCase())) {
    return text.slice(org.length).replace(/^\s*[-:–—·|,]?\s*/, '')
  }
  return text
}

/** Fraction of letters that are uppercase (0 when there are no letters). */
function uppercaseRatio(text: string): number {
  const letters = text.match(/\p{L}/gu)
  if (!letters || letters.length === 0) return 0
  const upper = text.match(/\p{Lu}/gu)
  return (upper?.length ?? 0) / letters.length
}

/** Lowercase everything (es locale) and capitalize the first letter. */
function toSentenceCase(text: string): string {
  const lower = text.toLocaleLowerCase('es')
  return lower.replace(/\p{L}/u, (c) => c.toLocaleUpperCase('es'))
}

/** Convert to sentence case only when the text is mostly uppercase (> 60%). */
function normalizeCase(text: string): string {
  return uppercaseRatio(text) > 0.6 ? toSentenceCase(text) : text
}

function truncateEllipsis(text: string, max: number): string {
  if (text.length <= max) return text
  return `${text.slice(0, max - 1).trimEnd()}…`
}

/** Clean a raw pedido text: strip boilerplate prefixes and normalize casing. */
function cleanPedidoText(opp: PedidoFields): { text: string; full: string } {
  const base = opp.objectDescription?.trim() || opp.description?.trim() || opp.title.trim()
  let cleaned = collapseWhitespace(base)
  cleaned = stripProcedurePrefix(cleaned)
  cleaned = stripExpedientePrefix(cleaned)
  cleaned = stripOrganismoPrefix(cleaned, opp.organismo)
  cleaned = collapseWhitespace(cleaned)
  cleaned = normalizeCase(cleaned)
  const full = cleaned || opp.title.trim()
  return { text: truncateEllipsis(full, PEDIDO_MAX_CHARS), full }
}

interface ItemGroup {
  /** Display name (sentence-cased when it was mostly uppercase). */
  display: string
  /** How many raw item names collapsed into this group. */
  count: number
}

/**
 * Group item names that are the same ignoring case, accents and whitespace, keeping
 * first-appearance order, e.g. three "SPLIT 12000" rows become one group count 3.
 */
function groupItemNames(itemNames: string[]): ItemGroup[] {
  const groups: ItemGroup[] = []
  const indexByKey = new Map<string, number>()
  for (const raw of itemNames) {
    const collapsed = collapseWhitespace(raw)
    if (!collapsed) continue
    const key = foldAccents(collapsed)
    const existing = indexByKey.get(key)
    if (existing === undefined) {
      indexByKey.set(key, groups.length)
      groups.push({ display: normalizeCase(collapsed), count: 1 })
    } else {
      groups[existing].count += 1
    }
  }
  return groups
}

/** "Equipo de aire acondicionado split ×3" (the "×N" only when more than one). */
function formatGroup(group: ItemGroup): string {
  return group.count > 1 ? `${group.display} ×${group.count}` : group.display
}

/**
 * Build "Ítems: a ×3, b, c (+N más)" from the tender's item names. Identical names
 * are grouped with a count; "(+N más)" counts the remaining DISTINCT names.
 */
function formatItems(itemNames: string[]): { text: string; full: string } {
  const groups = groupItemNames(itemNames)
  const shown = groups.slice(0, PEDIDO_MAX_ITEMS)
  const extra = groups.length - shown.length
  const shownText = shown.map(formatGroup).join(', ')
  const text = extra > 0 ? `Ítems: ${shownText} (+${extra} más)` : `Ítems: ${shownText}`
  return {
    text: truncateEllipsis(text, PEDIDO_MAX_CHARS),
    full: `Ítems: ${groups.map(formatGroup).join(', ')}`,
  }
}

/**
 * What is being requested, for list rows. When the tender's RSS text is generic
 * (reusing the shared isGenericText detector) and item names are available, the
 * pedido lists the items; otherwise it is the cleaned object text. `full` keeps the
 * untruncated string for a tooltip.
 */
export function opportunityPedido(opp: PedidoFields, itemNames?: string[]): PedidoResult {
  if (isGenericText(opp.title, opp.description ?? '') && itemNames && itemNames.length > 0) {
    const { text, full } = formatItems(itemNames)
    return { text, full, kind: 'items' }
  }
  const { text, full } = cleanPedidoText(opp)
  return { text, full, kind: 'text' }
}
