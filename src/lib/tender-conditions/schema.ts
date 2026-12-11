import { z } from 'zod'

// The structured, OBJECTIVE conditions of a call (one per tender, shared by
// every company): what the pliego requires, how to quote, key dates and the
// evaluation criteria — each fact with a verifiable citation. Unknown fields are
// null, never invented. Validated with zod; the same shape is given to the
// model as a tool input schema (TOOL_INPUT_SCHEMA). Bump SCHEMA_VERSION when the
// shape changes (stored rows of an older version are regenerated).

// 2: requirements extracted in their own tool call; value-in-quote checks.
// 3: requirement handling (IN_PROPOSAL / EXTERNAL / DATA); overview + particulars.
// 4: quoting + dates in their own call; every block recovered or repaired.
export const SCHEMA_VERSION = 4

export const citationSchema = z.object({
  /** File name of the document. */
  document: z.string().min(1),
  page: z.number().int().positive().nullable(),
  /** Literal, short (≤ 300 characters). */
  quote: z.string().min(1).max(300),
  /**
   * Set by code after the answer: the quote was found in that document's text
   * (true), found approximately ("approx": a window with token similarity ≥ 0.9)
   * or not found (false).
   */
  verified: z.union([z.boolean(), z.literal('approx')]).optional(),
  /** Set by code: the date / number reported is written in the quote (absent when not checked). */
  valueVerified: z.boolean().optional(),
  /**
   * Set when reading, never by the model: the date is ARCE's ("según ARCE":
   * the call's closing / opening) or calculated from a relative rule of the
   * quote ("5 días hábiles antes de la apertura"), with that rule.
   */
  valueBasis: z
    .object({ kind: z.enum(['ARCE', 'CALCULATED']), rule: z.string().max(300).optional() })
    .optional(),
})
export type Citation = z.infer<typeof citationSchema>

export const REQUIREMENT_CATEGORIES = [
  'DOCUMENTO',
  'GARANTIA',
  'VISITA',
  'MUESTRA',
  'TECNICO',
  'NORMA',
  'ADMINISTRATIVO',
  /** How to quote: currency, VAT basis, unit / total price, partial quoting (shown in Datos clave, not as a requirement). */
  'COTIZACION',
  'OTRO',
] as const

export type RequirementCategory = (typeof REQUIREMENT_CATEGORIES)[number]

export const REQUIREMENT_HANDLINGS = ['IN_PROPOSAL', 'EXTERNAL', 'DATA'] as const
export type RequirementHandling = (typeof REQUIREMENT_HANDLINGS)[number]

/** "YYYY-MM-DDTHH:mm" (Montevideo wall time) or "YYYY-MM-DD". */
const wallDateTime = z.string().regex(/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2})?$/)

export const requirementSchema = z.object({
  /** Stable slug ("garantia-mantenimiento-oferta"). */
  key: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
  category: z.enum(REQUIREMENT_CATEGORIES),
  title: z.string().min(1),
  detail: z.string().nullable(),
  mandatory: z.boolean(),
  /** The pliego says its absence disqualifies the offer. */
  exclusionary: z.boolean(),
  dueAt: wallDateTime.nullable(),
  citation: citationSchema,
  /**
   * How it is met: IN_PROPOSAL (a statement / datum inside the proposal),
   * EXTERNAL (done outside the document: visit, RUPE, certificates, guarantees,
   * samples, portal upload, signing) or DATA (a company datum to fill in).
   * Absent in v2 rows: derived by category (requirements.ts).
   */
  handling: z.enum(REQUIREMENT_HANDLINGS).optional(),
})
export type Requirement = z.infer<typeof requirementSchema>

const cited = <T extends z.ZodTypeAny>(value: T) => z.object({ value, citation: citationSchema }).nullable()

export const quotingSchema = z.object({
  currency: cited(z.enum(['UYU', 'USD', 'ANY'])),
  vatBasis: cited(z.enum(['SIN_IVA', 'CON_IVA', 'DESGLOSADO'])),
  partialItemsAllowed: cited(z.boolean()),
  maxPrice: cited(z.string()),
  priceAdjustment: cited(z.string()),
})
export type Quoting = z.infer<typeof quotingSchema>

export const datesSchema = z.object({
  siteVisit: cited(wallDateTime),
  questionsDeadline: cited(wallDateTime),
  opening: cited(wallDateTime),
  deliveryMaxDays: cited(z.number().int().nonnegative()),
  offerValidityDays: cited(z.number().int().nonnegative()),
})
export type KeyDates = z.infer<typeof datesSchema>

export const criterionSchema = z.object({
  criterion: z.string().min(1),
  weight: z.string().nullable(),
  citation: citationSchema,
})

export const particularSchema = z.object({
  title: z.string().min(1),
  detail: z.string().min(1),
  citation: citationSchema,
})
export type Particular = z.infer<typeof particularSchema>

export const conditionsSchema = z.object({
  /**
   * v3: the object and scope in 2–3 sentences — no dates, amounts, items,
   * currency / VAT, documents or criteria (each of those lives in its own
   * section).
   */
  overview: z.string().min(1).optional(),
  /** v3: what has no place in dates / quoting / requirements / criteria (delivery zones, payment…). */
  particulars: z.array(particularSchema).optional(),
  /** v2 rows only: the old free summary (shown until the row is regenerated). */
  summaryMd: z.string().min(1).optional(),
  requirements: z.array(requirementSchema),
  quoting: quotingSchema,
  dates: datesSchema,
  evaluationCriteria: z.array(criterionSchema),
  /** Requirements could not be extracted (the panel says so instead of an empty list). */
  requirementsMissing: z.boolean().optional(),
  /** How to quote could not be extracted ("No pudimos extraer la forma de cotizar"). */
  quotingMissing: z.boolean().optional(),
  /** The particulars could not be extracted. */
  particularsMissing: z.boolean().optional(),
})
export type TenderConditionsData = z.infer<typeof conditionsSchema>

// --- The tool input schema given to the model (JSON Schema) -------------------

const citationJson = {
  type: 'object',
  properties: {
    document: { type: 'string', description: 'Nombre del archivo del documento citado.' },
    page: { type: ['integer', 'null'], description: 'Número de página, o null si no se sabe.' },
    quote: {
      type: 'string',
      minLength: 1,
      maxLength: 300,
      description: 'Texto LITERAL copiado del documento, como máximo 300 caracteres: solo la frase que prueba el dato.',
    },
  },
  required: ['document', 'page', 'quote'],
  additionalProperties: false,
}

const citedJson = (value: Record<string, unknown>, description: string) => ({
  description: `${description} Si el documento no lo dice, el campo entero es null (nunca { "value": null }).`,
  anyOf: [
    { type: 'null' },
    {
      type: 'object',
      properties: { value, citation: citationJson },
      required: ['value', 'citation'],
      additionalProperties: false,
    },
  ],
})

const wallJson = { type: 'string', description: 'Hora de pared de Montevideo: "YYYY-MM-DDTHH:mm" o "YYYY-MM-DD".' }

/** First tool (v4): the short summary, the particulars and the evaluation criteria. */
export const TOOL_INPUT_SCHEMA = {
  type: 'object',
  properties: {
    overview: {
      type: 'string',
      minLength: 1,
      description:
        'En pocas palabras: 2 o 3 oraciones con el objeto y el alcance del llamado. PROHIBIDO incluir fechas, montos, ítems o cantidades, moneda o IVA, documentos a presentar o criterios de evaluación (tienen su propio lugar).',
    },
    particulars: {
      type: 'array',
      description:
        'Solo información que NO cabe en dates, quoting, requisitos ni criterios: zonas o lugares de entrega o instalación, plazos de entrega por grupo o cantidad, ajuste de precios, descuentos por volumen, forma de pago. Sin tablas de ítems. [] si no hay.',
      items: {
        type: 'object',
        properties: { title: { type: 'string', minLength: 1 }, detail: { type: 'string', minLength: 1 }, citation: citationJson },
        required: ['title', 'detail', 'citation'],
        additionalProperties: false,
      },
    },
    evaluationCriteria: {
      type: 'array',
      description: 'Array JSON de criterios (nunca un texto con JSON adentro); [] si no hay.',
      items: {
        type: 'object',
        properties: {
          criterion: { type: 'string', minLength: 1 },
          weight: { type: ['string', 'null'], description: 'Ponderación tal como la dice el pliego, o null.' },
          citation: citationJson,
        },
        required: ['criterion', 'weight', 'citation'],
        additionalProperties: false,
      },
    },
  },
  required: ['overview', 'particulars', 'evaluationCriteria'],
  additionalProperties: false,
} as const

/** Second tool (v4): how to quote and the key dates, on their own (a small schema the model keeps as objects). */
export const QUOTING_TOOL_SCHEMA = {
  type: 'object',
  properties: {
    quoting: {
      type: 'object',
      properties: {
        currency: citedJson({ type: 'string', enum: ['UYU', 'USD', 'ANY'] }, 'Moneda de cotización.'),
        vatBasis: citedJson({ type: 'string', enum: ['SIN_IVA', 'CON_IVA', 'DESGLOSADO'] }, 'Base de IVA de los precios.'),
        partialItemsAllowed: citedJson({ type: 'boolean' }, 'Si se puede cotizar parte de los ítems.'),
        maxPrice: citedJson({ type: 'string' }, 'Precio máximo o tope, tal como lo dice el pliego.'),
        priceAdjustment: citedJson({ type: 'string' }, 'Fórmula o régimen de ajuste de precios.'),
      },
      required: ['currency', 'vatBasis', 'partialItemsAllowed', 'maxPrice', 'priceAdjustment'],
      additionalProperties: false,
    },
    dates: {
      type: 'object',
      properties: {
        siteVisit: citedJson(wallJson, 'Visita obligatoria o recomendada.'),
        questionsDeadline: citedJson(wallJson, 'Plazo para consultas / aclaraciones.'),
        opening: citedJson(wallJson, 'Apertura de ofertas.'),
        deliveryMaxDays: citedJson({ type: 'integer' }, 'Plazo máximo de entrega, en días.'),
        offerValidityDays: citedJson({ type: 'integer' }, 'Mantenimiento de oferta, en días.'),
      },
      required: ['siteVisit', 'questionsDeadline', 'opening', 'deliveryMaxDays', 'offerValidityDays'],
      additionalProperties: false,
    },
  },
  required: ['quoting', 'dates'],
  additionalProperties: false,
} as const

/** Repair tool: only the particulars (when they came unusable). */
export const PARTICULARS_TOOL_SCHEMA = {
  type: 'object',
  properties: {
    particulars: {
      type: 'array',
      description:
        'Solo información que NO cabe en dates, quoting, requisitos ni criterios: zonas o lugares de entrega o instalación, plazos de entrega por grupo o cantidad, ajuste de precios, descuentos por volumen, forma de pago. Sin tablas de ítems. [] si no hay.',
      items: {
        type: 'object',
        properties: { title: { type: 'string', minLength: 1 }, detail: { type: 'string', minLength: 1 }, citation: citationJson },
        required: ['title', 'detail', 'citation'],
        additionalProperties: false,
      },
    },
  },
  required: ['particulars'],
  additionalProperties: false,
} as const

/** The second tool: only the list of requirements (a minimal schema, so it comes back as an array). */
export const REQUIREMENTS_TOOL_SCHEMA = {
  type: 'object',
  properties: {
    requirements: {
      type: 'array',
      description: 'Array JSON de requisitos (nunca un texto con JSON adentro); [] si no hay.',
      items: {
        type: 'object',
        properties: {
          key: { type: 'string', pattern: '^[a-z0-9]+(-[a-z0-9]+)*$', description: 'Slug estable en minúsculas con guiones.' },
          category: { type: 'string', enum: [...REQUIREMENT_CATEGORIES] },
          title: { type: 'string' },
          detail: { type: ['string', 'null'] },
          mandatory: { type: 'boolean' },
          exclusionary: { type: 'boolean', description: 'true solo si el pliego dice que su falta descalifica la oferta.' },
          dueAt: { ...wallJson, type: ['string', 'null'] },
          citation: citationJson,
          handling: {
            type: 'string',
            enum: [...REQUIREMENT_HANDLINGS],
            description:
              'IN_PROPOSAL: se cumple con una declaración o dato dentro de la propuesta (cumplimiento técnico, normas, plazos, forma de cotizar). EXTERNAL: gestión fuera del documento (visitas, RUPE, certificados, garantías, muestras, subir al portal, firmar). DATA: un dato de la empresa que hay que cargar.',
          },
        },
        required: ['key', 'category', 'title', 'detail', 'mandatory', 'exclusionary', 'dueAt', 'citation', 'handling'],
        additionalProperties: false,
      },
    },
  },
  required: ['requirements'],
  additionalProperties: false,
} as const
