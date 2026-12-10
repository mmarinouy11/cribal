import type { z } from 'zod'
import {
  conditionsSchema,
  criterionSchema,
  datesSchema,
  quotingSchema,
  requirementSchema,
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

/** The list at `key`: an array, or a JSON string of one; else [] with a warning. */
function readList(root: Obj, key: string, warnings: string[]): unknown[] {
  const raw = root[key]
  if (raw === undefined || raw === null) {
    warnings.push(`${key}: ausente, se toma como lista vacía`)
    return []
  }
  const value = unwrapJsonString(raw)
  if (Array.isArray(value)) {
    if (typeof raw === 'string') warnings.push(`${key}: llegó como texto JSON, se leyó como lista`)
    return value
  }
  warnings.push(`${key}: no es una lista (${typeof raw}), se toma como lista vacía`)
  return []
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
  if (out.dueAt === undefined || out.dueAt === '') out.dueAt = null
  if (out.dueAt !== null && !requirementSchema.shape.dueAt.safeParse(out.dueAt).success) {
    warnings.push(`${path}.dueAt: fecha "${String(out.dueAt)}" no reconocida, se omite`)
    out.dueAt = null
  }
  return out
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
  warnings: string[]
): z.infer<S> {
  let group = unwrapJsonString(root[key])
  if (!isObj(group)) {
    if (group !== undefined && group !== null) warnings.push(`${key}: no es un objeto, todos sus campos quedan vacíos`)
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
  return out as z.infer<S>
}

export function normalizeConditionsInput(input: unknown): NormalizeResult {
  const warnings: string[] = []
  const root = unwrapJsonString(input)
  if (!isObj(root)) return { ok: false, error: 'La respuesta no es un objeto con las condiciones', warnings }
  const summaryMd = typeof root.summaryMd === 'string' ? root.summaryMd.trim() : ''
  if (!summaryMd) return { ok: false, error: 'summaryMd: falta el resumen', warnings }

  const data = {
    summaryMd,
    requirements: keepValid(
      readList(root, 'requirements', warnings),
      'requirements',
      requirementSchema,
      (v, p) => normalizeRequirement(v, p, warnings),
      warnings
    ),
    quoting: normalizeCitedGroup(root, 'quoting', quotingSchema, warnings),
    dates: normalizeCitedGroup(root, 'dates', datesSchema, warnings),
    evaluationCriteria: keepValid(
      readList(root, 'evaluationCriteria', warnings),
      'evaluationCriteria',
      criterionSchema,
      (v, p) => {
        const c = unwrapJsonString(v)
        return isObj(c)
          ? { ...c, weight: c.weight === undefined || c.weight === '' ? null : c.weight, citation: fixCitation(c.citation, `${p}.citation`, warnings) }
          : c
      },
      warnings
    ),
  }
  // Belt and braces: every part was validated above, so this only catches a bug.
  const final = conditionsSchema.safeParse(data)
  if (!final.success) return { ok: false, error: issuesText(final.error), warnings }
  return { ok: true, data: final.data, warnings }
}
