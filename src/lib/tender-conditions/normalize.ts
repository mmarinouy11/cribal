import type { z } from 'zod'
import { jsonrepair } from 'jsonrepair'
import { categoryFromTitle } from './requirements'
import {
  conditionsSchema,
  criterionSchema,
  datesSchema,
  quotingSchema,
  requirementSchema,
  particularSchema,
  REQUIREMENT_CATEGORIES,
  REQUIREMENT_HANDLINGS,
  type Particular,
  type Requirement,
  type TenderConditionsData,
} from './schema'

// Tolerant reading of the model's tool input, BEFORE zod: one bad field must
// not throw away a whole extraction. Fixes what is safe to fix (an array sent
// as a JSON string, { value: null } instead of null, a quote over 300
// characters), drops what cannot be fixed (one invalid requirement) with a
// warning, and fails only when nothing usable is left (no summary, or a root
// that is not the expected object). Pure.

export const MAX_QUOTE_CHARS = 300

export type NormalizeResult =
  | { ok: true; data: TenderConditionsData; warnings: string[] }
  | { ok: false; error: string; warnings: string[] }

type Obj = Record<string, unknown>

function isObj(value: unknown): value is Obj {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** A JSON string holding an object/array → its value; anything else as is. */
function unwrapJsonString(value: unknown): unknown {
  if (typeof value !== 'string') return value
  const t = value.trim()
  if (!t.startsWith('{') && !t.startsWith('[')) return value
  try {
    return JSON.parse(t) as unknown
  } catch {
    return value
  }
}

/** Cut at a word boundary to at most `max` characters (the cut is a substring of the original). */
export function truncateQuote(quote: string, max = MAX_QUOTE_CHARS): string {
  const t = quote.trim()
  if (t.length <= max) return t
  const head = t.slice(0, max)
  const space = head.lastIndexOf(' ')
  return (space > max * 0.5 ? head.slice(0, space) : head).trim()
}

function slugify(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
}

function issuesText(error: z.ZodError): string {
  return error.issues
    .slice(0, 3)
    .map((i) => `${i.path.join('.') || '(raíz)'}: ${i.message}`)
    .join('; ')
}

/** Fix a citation in place where it is safe: long quote, page as text / 0. */
function fixCitation(value: unknown, path: string, warnings: string[]): unknown {
  const c = unwrapJsonString(value)
  if (!isObj(c)) return c
  const out: Obj = { ...c }
  if (typeof out.quote === 'string' && out.quote.trim().length > MAX_QUOTE_CHARS) {
    out.quote = truncateQuote(out.quote)
    warnings.push(`${path}.quote: cita recortada a ${MAX_QUOTE_CHARS} caracteres`)
  }
  if (typeof out.page === 'string' && /^\d+$/.test(out.page.trim())) out.page = Number(out.page.trim())
  if (out.page === undefined || out.page === 0 || (typeof out.page === 'number' && !Number.isInteger(out.page))) out.page = null
  return out
}

/** The first balanced open…close span of a text (brackets inside JSON strings ignored), or null. */
function firstBalanced(text: string, open: '[' | '{', close: ']' | '}'): string | null {
  const start = text.indexOf(open)
  if (start < 0) return null
  let depth = 0
  let inString = false
  let escaped = false
  for (let i = start; i < text.length; i++) {
    const ch = text[i]
    if (inString) {
      if (escaped) escaped = false
      else if (ch === '\\') escaped = true
      else if (ch === '"') inString = false
      continue
    }
    if (ch === '"') inString = true
    else if (ch === open) depth++
    else if (ch === close) {
      depth--
      if (depth === 0) return text.slice(start, i + 1)
    }
  }
  return null
}

/** The first balanced [...] of a text (brackets inside JSON strings ignored), or null. */
export function firstBalancedArray(text: string): string | null {
  return firstBalanced(text, '[', ']')
}

type JsonKind = 'array' | 'object'
type Recovered<K extends JsonKind> = K extends 'array' ? unknown[] : Obj

function parseAs<K extends JsonKind>(text: string, kind: K, wrapKey: string | undefined, depth = 0): Recovered<K> | null {
  try {
    const value: unknown = JSON.parse(text)
    // Double-encoded ("\"[...]\""), or the whole tool input as a string.
    if (typeof value === 'string' && depth < 2) return parseAs(value, kind, wrapKey, depth + 1)
    if (kind === 'array') {
      if (Array.isArray(value)) return value as Recovered<K>
      // { "requirements": [...] } / any object holding one list.
      if (isObj(value)) {
        const lists = Object.values(value).filter(Array.isArray)
        if (lists.length === 1) return lists[0] as Recovered<K>
      }
      return null
    }
    if (isObj(value)) return (wrapKey && isObj(value[wrapKey]) ? value[wrapKey] : value) as Recovered<K>
  } catch {
    // not JSON as is
  }
  return null
}

/**
 * Escape the quotes a model left unescaped INSIDE a JSON string — e.g. a
 * citation "…(ver Parte II. "Especificaciones Técnicas") Se considerará…"
 * (1373339). A quote inside a string closes it only when the next
 * non-space character can follow a string value (, : } ] or the end);
 * otherwise it is text and gets escaped. Pure.
 */
export function escapeInnerQuotes(text: string): string {
  let out = ''
  let inString = false
  let escaped = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (!inString) {
      if (ch === '"') inString = true
      out += ch
      continue
    }
    if (escaped) {
      escaped = false
      out += ch
      continue
    }
    if (ch === '\\') {
      escaped = true
      out += ch
      continue
    }
    if (ch === '"') {
      const next = text.slice(i + 1).match(/^\s*(.)/)?.[1]
      if (next === undefined || next === ',' || next === ':' || next === '}' || next === ']') {
        inString = false
        out += ch
      } else {
        out += '\\"'
      }
      continue
    }
    out += ch
  }
  return out
}

/** jsonrepair, or null when it gives up. */
function repaired(text: string): string | null {
  try {
    return jsonrepair(text)
  } catch {
    return null
  }
}

/**
 * Recover a list or an object the model sent as text: plain JSON, JSON with
 * text around it (the first balanced [...] / {...}), double encoding, double
 * escapes (\\" → "), single quotes or Python literals, unescaped quotes
 * inside strings, and whatever jsonrepair fixes (trailing / missing commas,
 * truncation…) — always before giving the block up. `wrapKey` unwraps
 * { "quoting": {...} }. Null when nothing parses. Pure.
 */
export function recoverJson<K extends JsonKind>(text: string, kind: K, wrapKey?: string): Recovered<K> | null {
  const [open, close] = kind === 'array' ? (['[', ']'] as const) : (['{', '}'] as const)
  const direct = parseAs(text.trim(), kind, wrapKey)
  if (direct) return direct
  const candidates = new Set<string>()
  const add = (t: string | null) => {
    if (t) candidates.add(t)
  }
  add(firstBalanced(text, open, close))
  const unescaped = text.replace(/\\"/g, '"').replace(/\\n/g, '\n')
  add(unescaped)
  add(firstBalanced(unescaped, open, close))
  for (const c of [...candidates]) {
    if (!c.includes('"') || /'\s*:/.test(c)) {
      add(
        c
          .replace(/'/g, '"')
          .replace(/\bTrue\b/g, 'true')
          .replace(/\bFalse\b/g, 'false')
          .replace(/\bNone\b/g, 'null')
      )
    }
  }
  const tryAll = (list: Iterable<string>) => {
    for (const c of list) {
      const inner = firstBalanced(c, open, close)
      const parsed = parseAs(c, kind, wrapKey) ?? (inner ? parseAs(inner, kind, wrapKey) : null)
      if (parsed) return parsed
    }
    return null
  }
  const plain = tryAll(candidates)
  if (plain) return plain
  // Almost-valid JSON: inner quotes escaped, then jsonrepair.
  const fixes = new Set<string>()
  for (const c of candidates) {
    const escapedQuotes = escapeInnerQuotes(c)
    fixes.add(escapedQuotes)
    for (const r of [repaired(escapedQuotes), repaired(c)]) if (r) fixes.add(r)
  }
  return tryAll(fixes)
}

/** A list sent as text (see recoverJson). */
export function recoverJsonArray(text: string): unknown[] | null {
  return recoverJson(text, 'array')
}

/** First 800 characters of a raw value, for the log. */
export function rawSample(value: unknown): string {
  const text = typeof value === 'string' ? value : JSON.stringify(value) ?? String(value)
  return text.slice(0, 800)
}

/** How a block of the answer came: with content, well-formed but empty, or unusable. */
export type BlockState = 'ok' | 'empty' | 'unusable'

/** Per block: its state and, when it was not the expected shape, its raw value (first 800 characters). */
export interface BlockDiagnostics {
  state: Record<string, BlockState>
  raw: Record<string, string>
}

export function newDiagnostics(): BlockDiagnostics {
  return { state: {}, raw: {} }
}

/**
 * The list at `key`: an array, or text a list can be recovered from; else []
 * with a warning. `raw` collects the raw value when it was not an array.
 */
function readList(
  root: Obj,
  key: string,
  warnings: string[],
  raw?: { sample: string | null },
  diag?: BlockDiagnostics
): unknown[] {
  const value = root[key]
  const done = (list: unknown[], state: BlockState) => {
    if (diag) diag.state[key] = state
    return list
  }
  if (value === undefined || value === null) {
    warnings.push(`${key}: ausente, se toma como lista vacía`)
    return done([], 'unusable')
  }
  if (Array.isArray(value)) return done(value, value.length ? 'ok' : 'empty')
  const sample = rawSample(value)
  if (raw) raw.sample = sample
  if (diag) diag.raw[key] = sample
  if (typeof value === 'string') {
    const recovered = recoverJsonArray(value)
    if (recovered) {
      warnings.push(`${key}: llegó como texto, se recuperó la lista (${recovered.length})`)
      return done(recovered, recovered.length ? 'ok' : 'empty')
    }
  }
  warnings.push(`${key}: no es una lista (${typeof value}), se toma como lista vacía`)
  return done([], 'unusable')
}

function normalizeRequirement(value: unknown, path: string, warnings: string[]): unknown {
  const r = unwrapJsonString(value)
  if (!isObj(r)) return r
  const out: Obj = { ...r, citation: fixCitation(r.citation, `${path}.citation`, warnings) }
  if (typeof out.key !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(out.key)) {
    const slug = slugify(typeof out.key === 'string' && out.key ? out.key : typeof out.title === 'string' ? out.title : '')
    if (slug) out.key = slug
  }
  if (out.detail === undefined || out.detail === '') out.detail = null
  // An unknown handling is dropped (derived by category later), not the requirement.
  if (out.handling !== undefined && !isOneOf(REQUIREMENT_HANDLINGS, String(out.handling))) delete out.handling
  // An unknown category never drops the requirement: OTRO with a warning. A
  // handling value in its place (1373339: "DATA") is used as the handling,
  // and the category comes from the title.
  const title = typeof out.title === 'string' ? out.title : ''
  const category = typeof out.category === 'string' ? plainUpper(out.category) : ''
  if (isOneOf(REQUIREMENT_CATEGORIES, category)) {
    out.category = category
  } else if (isOneOf(REQUIREMENT_HANDLINGS, category)) {
    if (out.handling === undefined) out.handling = category
    out.category = categoryFromTitle(title)
    warnings.push(`${path}.category: "${category}" es un tratamiento; se usa como tal y la categoría sale del título (${out.category})`)
  } else {
    warnings.push(`${path}.category: ${out.category === undefined ? 'ausente' : `"${String(out.category)}" desconocida`}, se usa OTRO`)
    out.category = 'OTRO'
  }
  if (out.dueAt === undefined || out.dueAt === '') out.dueAt = null
  if (out.dueAt !== null && !requirementSchema.shape.dueAt.safeParse(out.dueAt).success) {
    warnings.push(`${path}.dueAt: fecha "${String(out.dueAt)}" no reconocida, se omite`)
    out.dueAt = null
  }
  return out
}

function isOneOf<T extends string>(list: readonly T[], value: string): value is T {
  return (list as readonly string[]).includes(value)
}

/** "Técnico " → "TECNICO". */
function plainUpper(value: string): string {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toUpperCase()
}

/** Keep the valid elements of a list; drop the others with a warning. */
function keepValid<T>(
  items: unknown[],
  key: string,
  schema: z.ZodType<T>,
  fix: (value: unknown, path: string) => unknown,
  warnings: string[]
): T[] {
  const out: T[] = []
  items.forEach((item, i) => {
    const parsed = schema.safeParse(fix(item, `${key}.${i}`))
    if (parsed.success) out.push(parsed.data)
    else warnings.push(`${key}.${i} descartado: ${issuesText(parsed.error)}`)
  })
  return out
}

/** Each cited field of quoting / dates: valid, or null (with a warning unless it was simply empty). */
function normalizeCitedGroup<S extends z.AnyZodObject>(
  root: Obj,
  key: 'quoting' | 'dates',
  schema: S,
  warnings: string[],
  diag?: BlockDiagnostics
): z.infer<S> {
  const value = root[key]
  let group: unknown = value
  let unusable = false
  if (typeof value === 'string') {
    if (diag) diag.raw[key] = rawSample(value)
    const recovered = recoverJson(value, 'object', key)
    if (recovered) warnings.push(`${key}: llegó como texto, se recuperó el objeto`)
    group = recovered
  }
  if (!isObj(group)) {
    unusable = true
    if (value !== undefined && value !== null) {
      if (diag && !(key in diag.raw)) diag.raw[key] = rawSample(value)
      warnings.push(`${key}: no es un objeto, todos sus campos quedan vacíos`)
    }
    group = {}
  }
  const out: Obj = {}
  for (const [field, fieldSchema] of Object.entries(schema.shape as Record<string, z.ZodTypeAny>)) {
    const path = `${key}.${field}`
    const raw = unwrapJsonString((group as Obj)[field])
    if (raw === undefined || raw === null) {
      out[field] = null
      continue
    }
    if (isObj(raw) && (raw.value === null || raw.value === undefined || raw.value === '')) {
      out[field] = null // { value: null, citation } — nothing to say.
      continue
    }
    const candidate = isObj(raw) ? { ...raw, citation: fixCitation(raw.citation, `${path}.citation`, warnings) } : raw
    const parsed = fieldSchema.safeParse(candidate)
    if (parsed.success) out[field] = parsed.data
    else {
      warnings.push(`${path} descartado: ${issuesText(parsed.error)}`)
      out[field] = null
    }
  }
  if (diag) diag.state[key] = unusable ? 'unusable' : Object.values(out).some((v) => v !== null) ? 'ok' : 'empty'
  return out as z.infer<S>
}

export type MainConditions = Omit<TenderConditionsData, 'requirements' | 'requirementsMissing' | 'summaryMd'> & {
  overview: string
  particulars: Particular[]
}

const DATE_IN_TEXT = /(?<!\d)\d{1,2}\s*[/.-]\s*\d{1,2}\s*[/.-]\s*\d{2,4}(?!\d)/

/**
 * The overview without what belongs elsewhere: sentences / lines with a
 * dd/mm/aaaa date and markdown table rows are dropped (dates and items have
 * their own place). Pure.
 */
export function cleanOverview(text: string): { overview: string; dropped: number } {
  let dropped = 0
  const lines = text
    .split(/\n+/)
    .map((l) => l.trim())
    .filter((l) => {
      const table = (l.match(/\|/g)?.length ?? 0) >= 2 || /^\|?\s*:?-{3,}/.test(l)
      if (table) dropped++
      return l.length > 0 && !table
    })
  const sentences = lines
    .join(' ')
    .split(/(?<=[.!?])\s+/)
    .filter((sentence) => {
      if (DATE_IN_TEXT.test(sentence)) {
        dropped++
        return false
      }
      return sentence.trim().length > 0
    })
  return { overview: sentences.join(' ').replace(/^#+\s*/, '').trim(), dropped }
}

/** The first tool's answer (summary, quoting, dates, criteria). */
function readParticulars(root: Obj, warnings: string[], diag?: BlockDiagnostics): Particular[] {
  return keepValid(
    readList(root, 'particulars', warnings, undefined, diag),
    'particulars',
    particularSchema,
    (v, p) => {
      const c = unwrapJsonString(v)
      return isObj(c) ? { ...c, citation: fixCitation(c.citation, `${p}.citation`, warnings) } : c
    },
    warnings
  )
}

function readCriteria(root: Obj, warnings: string[], diag?: BlockDiagnostics) {
  return keepValid(
    readList(root, 'evaluationCriteria', warnings, undefined, diag),
    'evaluationCriteria',
    criterionSchema,
    (v, p) => {
      const c = unwrapJsonString(v)
      return isObj(c)
        ? {
            ...c,
            weight: c.weight === undefined || c.weight === '' ? null : c.weight,
            citation: fixCitation(c.citation, `${p}.citation`, warnings),
          }
        : c
    },
    warnings
  )
}

type SummaryPart = Pick<MainConditions, 'overview' | 'particulars' | 'evaluationCriteria'>
type QuotingPart = Pick<MainConditions, 'quoting' | 'dates'>

/** The first tool (v4): overview, particulars and evaluation criteria. */
export function normalizeSummaryInput(
  input: unknown
):
  | { ok: true; data: SummaryPart; warnings: string[]; diagnostics: BlockDiagnostics }
  | { ok: false; error: string; warnings: string[]; diagnostics: BlockDiagnostics } {
  const warnings: string[] = []
  const diagnostics = newDiagnostics()
  const root = unwrapJsonString(input)
  if (!isObj(root)) return { ok: false, error: 'La respuesta no es un objeto con las condiciones', warnings, diagnostics }
  // v3 sends `overview`; an answer in the v2 shape (`summaryMd`) is read as one.
  const raw = typeof root.overview === 'string' ? root.overview : typeof root.summaryMd === 'string' ? root.summaryMd : ''
  const { overview, dropped } = cleanOverview(raw)
  if (dropped > 0) warnings.push(`overview: ${dropped} línea(s) con fechas o tablas descartadas`)
  if (!overview) return { ok: false, error: 'overview: falta el resumen (2 o 3 oraciones, sin fechas ni ítems)', warnings, diagnostics }
  return {
    ok: true,
    warnings,
    diagnostics,
    data: { overview, particulars: readParticulars(root, warnings, diagnostics), evaluationCriteria: readCriteria(root, warnings, diagnostics) },
  }
}

/** The quoting tool (v4): quoting and key dates — the whole input may come as text too. */
export function normalizeQuotingInput(input: unknown): { data: QuotingPart; warnings: string[]; diagnostics: BlockDiagnostics } {
  const warnings: string[] = []
  const diagnostics = newDiagnostics()
  let root = unwrapJsonString(input)
  if (typeof root === 'string') root = recoverJson(root, 'object') ?? {}
  const obj: Obj = isObj(root) ? root : {}
  return {
    warnings,
    diagnostics,
    data: {
      quoting: normalizeCitedGroup(obj, 'quoting', quotingSchema, warnings, diagnostics),
      dates: normalizeCitedGroup(obj, 'dates', datesSchema, warnings, diagnostics),
    },
  }
}

/** The particulars repair tool: only the list. */
export function normalizeParticularsInput(input: unknown): { particulars: Particular[]; warnings: string[]; diagnostics: BlockDiagnostics } {
  const warnings: string[] = []
  const diagnostics = newDiagnostics()
  const value = unwrapJsonString(input)
  const root: Obj = Array.isArray(value) ? { particulars: value } : isObj(value) ? value : { particulars: value }
  return { particulars: readParticulars(root, warnings, diagnostics), warnings, diagnostics }
}

/** A single answer with every main block (the v3 shape; kept for tests and old data). */
export function normalizeMainInput(
  input: unknown
):
  | { ok: true; data: MainConditions; warnings: string[]; diagnostics: BlockDiagnostics }
  | { ok: false; error: string; warnings: string[]; diagnostics: BlockDiagnostics } {
  const summary = normalizeSummaryInput(input)
  if (!summary.ok) return summary
  const quoting = normalizeQuotingInput(unwrapJsonString(input))
  return {
    ok: true,
    data: { ...summary.data, ...quoting.data },
    warnings: [...summary.warnings, ...quoting.warnings],
    diagnostics: {
      state: { ...summary.diagnostics.state, ...quoting.diagnostics.state },
      raw: { ...summary.diagnostics.raw, ...quoting.diagnostics.raw },
    },
  }
}

export interface RequirementsResult {
  requirements: Requirement[]
  warnings: string[]
  /** First 800 characters of the raw value when it was not an array (for the log). */
  rawSample: string | null
  /** The answer had no usable list at all (not an array, nothing recoverable). */
  unusable: boolean
}

/** The requirements tool's answer ({ requirements: [...] }, or the list / text itself). */
export function normalizeRequirementsInput(input: unknown): RequirementsResult {
  const warnings: string[] = []
  const raw = { sample: null as string | null }
  const value = unwrapJsonString(input)
  const root: Obj = Array.isArray(value) ? { requirements: value } : isObj(value) ? value : { requirements: value }
  const list = readList(root, 'requirements', warnings, raw)
  const unusable = list.length === 0 && root.requirements !== undefined && !Array.isArray(root.requirements) && raw.sample !== null
  const requirements = keepValid(
    list,
    'requirements',
    requirementSchema,
    (v, p) => normalizeRequirement(v, p, warnings),
    warnings
  )
  return { requirements, warnings, rawSample: raw.sample, unusable }
}

/**
 * Whether an empty requirement list is suspicious: the summary talks about
 * requirements, or the documents are long enough to have some. Pure.
 */
export function requirementsExpected(summaryText: string, documentWords: number): boolean {
  return /requisit|deber[áa]n? (presentar|adjuntar|acreditar)|exig|garant[íi]a|rupe|certificad/i.test(summaryText) || documentWords > REQUIREMENTS_EXPECTED_WORDS
}

/** Documents longer than this (in words) are expected to state requirements. */
export const REQUIREMENTS_EXPECTED_WORDS = 1500

/** Both answers in one object (the shape of a single-tool answer, kept for tests and old data). */
export function normalizeConditionsInput(input: unknown): NormalizeResult {
  const main = normalizeMainInput(input)
  if (!main.ok) return main
  const root = unwrapJsonString(input) as Obj
  const reqs = normalizeRequirementsInput({ requirements: root.requirements ?? null })
  const data = { ...main.data, requirements: reqs.requirements }
  // Belt and braces: every part was validated above, so this only catches a bug.
  const final = conditionsSchema.safeParse(data)
  if (!final.success) return { ok: false, error: issuesText(final.error), warnings: [...main.warnings, ...reqs.warnings] }
  return { ok: true, data: final.data, warnings: [...main.warnings, ...reqs.warnings] }
}
