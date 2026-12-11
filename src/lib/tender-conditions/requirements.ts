import type { Requirement, RequirementCategory, RequirementHandling } from './schema'
import { normalizeForQuote } from './verify'

// Requirement helpers shared by the pliego panel and the compliance checklist.
// Pure, unit-tested.

/**
 * How a requirement of a v2 row (no `handling`) is met, by category:
 * VISITA / GARANTIA / MUESTRA / ADMINISTRATIVO → EXTERNAL; TECNICO / NORMA →
 * IN_PROPOSAL; DOCUMENTO → EXTERNAL unless it is the offer itself ("oferta en
 * PDF membretada y firmada", "cotización"), which the proposal is; OTRO →
 * IN_PROPOSAL.
 */
export function deriveHandling(r: Pick<Requirement, 'category' | 'title' | 'detail'>): RequirementHandling {
  switch (r.category) {
    case 'VISITA':
    case 'GARANTIA':
    case 'MUESTRA':
    case 'ADMINISTRATIVO':
      return 'EXTERNAL'
    case 'TECNICO':
    case 'NORMA':
    case 'COTIZACION':
    case 'OTRO':
      return 'IN_PROPOSAL'
    case 'DOCUMENTO': {
      const text = normalizeForQuote(`${r.title} ${r.detail ?? ''}`)
      const isOffer = /\b(oferta|propuesta|cotizacion(es)?)\b/.test(text)
      const isOther = /garantia|certificad|constancia|rupe|dgi|bps|declaracion jurada|folleto|catalogo|muestra|poder|estatuto/.test(text)
      return isOffer && !isOther ? 'IN_PROPOSAL' : 'EXTERNAL'
    }
  }
}

/** The requirement's handling: the model's (v3) or the derived one (v2). */
export function requirementHandling(r: Requirement): RequirementHandling {
  return r.handling ?? deriveHandling(r)
}

export type RequirementBadge = 'EXCLUYENTE' | 'OBLIGATORIO' | 'CONDICIONAL' | 'OPCIONAL'

/**
 * One badge per requirement. Exclusionary but optional ("visitas opcionales,
 * pero sin constancia no se considera…") is CONDICIONAL — never "Excluyente"
 * and "Opcional" together.
 */
export function requirementBadge(r: Pick<Requirement, 'exclusionary' | 'mandatory'>): RequirementBadge {
  if (r.exclusionary) return r.mandatory ? 'EXCLUYENTE' : 'CONDICIONAL'
  return r.mandatory ? 'OBLIGATORIO' : 'OPCIONAL'
}

/** Label and tooltip of each badge (styles live in the component: Tailwind does not scan src/lib). */
export const BADGE_META: Record<RequirementBadge, { label: string; title?: string }> = {
  EXCLUYENTE: { label: 'Excluyente' },
  OBLIGATORIO: { label: 'Obligatorio' },
  CONDICIONAL: { label: 'Condicional', title: 'Excluyente solo si aplica' },
  OPCIONAL: { label: 'Opcional' },
}

/** Order in lists: excluyentes, obligatorios, condicionales, opcionales. */
export const BADGE_ORDER: Record<RequirementBadge, number> = { EXCLUYENTE: 0, OBLIGATORIO: 1, CONDICIONAL: 2, OPCIONAL: 3 }

const pad = (n: number) => String(n).padStart(2, '0')

/** A stored wall date (Montevideo numbers in the UTC fields, lib/dates.ts) as "YYYY-MM-DDTHH:mm". */
export function wallIsoOf(date: Date): string {
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}T${pad(date.getUTCHours())}:${pad(
    date.getUTCMinutes()
  )}`
}

export interface OpeningInfo {
  /** Wall time shown as the opening ("YYYY-MM-DDTHH:mm" / "YYYY-MM-DD"). */
  value: string
  source: 'ARCE' | 'PLIEGO'
  /** When ARCE and the pliego differ: the pliego's value, for "el pliego indica X". */
  pliegoValue: string | null
}

/**
 * The opening / offer-reception date: ARCE's structured date (a wall ISO,
 * wallIsoOf of the opportunity's opening / closing date) is the source of
 * truth; the pliego's (model) value is shown only when ARCE has none, or as a
 * note when it differs (date or time).
 */
export function reconcileOpening(arce: string | null, model: { value: string } | null): OpeningInfo | null {
  if (arce) {
    const value = arce
    const differs = model !== null && !sameWall(model.value, value)
    return { value, source: 'ARCE', pliegoValue: differs ? model.value : null }
  }
  return model ? { value: model.value, source: 'PLIEGO', pliegoValue: null } : null
}

/** Same wall date, and same time when both have one. */
export function sameWall(a: string, b: string): boolean {
  if (a.slice(0, 10) !== b.slice(0, 10)) return false
  return !(a.includes('T') && b.includes('T')) || a.slice(11, 16) === b.slice(11, 16)
}

/**
 * A requirement's deadline: when it is the opening (the model's opening value,
 * or the opening day), ARCE's opening date is used instead.
 */
export function effectiveDueAt(
  dueAt: string | null,
  modelOpening: string | null,
  opening: OpeningInfo | null
): string | null {
  if (!dueAt || !opening || opening.source !== 'ARCE') return dueAt
  const isOpening =
    (modelOpening !== null && sameWall(dueAt, modelOpening)) || sameWall(dueAt, opening.value) || dueAt === opening.pliegoValue
  return isOpening ? opening.value : dueAt
}

const QUOTING_WORDS =
  /\b(moneda|monedas?\s+nacional|pesos uruguayos|dolares|impuestos?\s+incluidos?|con\s+impuestos|sin\s+impuestos|iva\s+(incluido|discriminado|desglosado)|con\s+iva|sin\s+iva|precio\s+(unitario|total)|precios\s+unitarios|cotizar\s+(todos|uno|en)|cotizacion(es)?\s+(parcial|total|se\s+haran|en)|cotizaciones\s+se\s+haran)\b/

/** A requirement about handing in a document: never "how to quote", whatever price it mentions. */
const DOCUMENT_ACTION = /\b(adjunt\w*|present\w*|firm\w*|membretad\w*|acompan\w*)\b/

/**
 * A requirement about how to quote (currency, VAT / taxes, unit price, range,
 * minimum quantity, brand / model fields…): category COTIZACION. The model's
 * category wins; the keyword check only rescues rows without a category of
 * their own (OTRO, e.g. v3 rows that predate COTIZACION), and never a title
 * about attaching, presenting or signing. Shown as the "Forma de cotizar"
 * group of Condiciones. Pure.
 */
export function isQuotingRequirement(r: Pick<Requirement, 'category' | 'title' | 'detail' | 'citation'>): boolean {
  if (r.category === 'COTIZACION') return true
  if (r.category !== 'OTRO') return false
  if (DOCUMENT_ACTION.test(normalizeForQuote(r.title))) return false
  return QUOTING_WORDS.test(normalizeForQuote(`${r.title} ${r.detail ?? ''}`))
}

/** Title words → category, for a requirement whose category is missing or unusable (first match wins). */
const CATEGORY_WORDS: [RequirementCategory, RegExp][] = [
  ['VISITA', /\bvisita/],
  ['GARANTIA', /\bgarantia/],
  ['MUESTRA', /\bmuestra/],
  ['NORMA', /\b(norma|unit|iso)\b/],
  ['ADMINISTRATIVO', /\b(rupe|inscripcion|registro|bps|dgi|bse)\b/],
  ['DOCUMENTO', /\b(certificad\w*|constancia|declaracion|formulario|ficha|catalogo|adjunt\w*|present\w*|firmad\w*|documento)\b/],
  ['TECNICO', /\b(tecnic\w*|especificacion\w*|instalacion|equipo\w*|potencia|capacidad)\b/],
]

/** The category a title suggests (OTRO when none; quoting words → COTIZACION). Pure. */
export function categoryFromTitle(title: string): RequirementCategory {
  const t = normalizeForQuote(title)
  for (const [category, words] of CATEGORY_WORDS) if (words.test(t)) return category
  return QUOTING_WORDS.test(t) ? 'COTIZACION' : 'OTRO'
}
