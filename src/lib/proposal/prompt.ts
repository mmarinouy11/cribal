import type { ConditionsAnalysis } from '@/lib/conditions'
import { conditionsBlock } from '@/lib/market/summary-prompt'
import { IVA_LABEL, isIvaRate } from '@/lib/quote/quote'
import { quoteDocument, type QuoteExportLine } from '@/lib/quote/export'
import { formatItemQuantity, type TenderItem } from '@/lib/scraper/arce-parser'
import { itemConditions } from '@/lib/market/constraints'
import { COVERAGE_RULES, PROPOSAL_TOOL_NAME } from '@/lib/compliance/coverage'

// Prompts of the AI proposal (generation and chat edits). Pure, unit-tested.
// The economic section is written to match "Mi cotización": the Word document
// inserts the quote table right after its introductory paragraph.
// The proposal goes to the buying organism, so the model may never invent a
// commercial commitment: terms, warranties, payment, offer validity, brands,
// years in business, certifications or any figure come only from the company
// profile, the pliego analysis or data the user entered; otherwise a visible
// "[COMPLETAR: …]" marker (lib/proposal/markers.ts) is written instead.

/** Title of the economic section with a quote table (the Word puts the table in it). */
export const ECONOMIC_SECTION = 'PROPUESTA ECONÓMICA'
/** Title of the economic section without quoted items (no table). */
export const ECONOMIC_SECTION_REFERENCE = 'PROPUESTA ECONÓMICA REFERENCIAL'

const FORMAT = `Escribí la propuesta en texto plano, sin usar markdown.
No uses asteriscos, numerales, guiones como bullets, ni ningún símbolo de formato.
Para separar secciones usá el nombre de la sección en mayúsculas seguido de dos puntos y salto de línea.
Ejemplo:
RESUMEN EJECUTIVO:
Texto del resumen aquí...

PROPUESTA DE VALOR:
Texto aquí...`

export const NO_INVENTION_RULES = `REGLAS SOBRE COMPROMISOS Y CIFRAS (obligatorias):
- Plazos de entrega o ejecución, garantías, formas y plazos de pago, mantenimiento de oferta, marcas representadas, años de trayectoria, certificaciones y cualquier otra cifra o compromiso comercial SOLO pueden salir de: (a) el perfil de la empresa, (b) el análisis del pliego de este llamado, o (c) los datos cargados por el usuario (su cotización, con marcas y modelos, o lo que indique en sus instrucciones).
- Si el pliego fija el dato (por ejemplo el plazo o la garantía), usalo y decilo: "según lo establecido en el pliego".
- Si un dato hace falta y no está en ninguna de esas fuentes, escribí un marcador visible con este formato exacto: [COMPLETAR: plazo de entrega], [COMPLETAR: garantía ofrecida], [COMPLETAR: forma de pago], etc. Nunca inventes un valor ni un rango.
- No inventes clientes, casos, cantidades de años ni cifras de la empresa.
- Afirmaciones sobre el estado de la empresa — inscripción en el RUPE, certificados al día (DGI, BPS u otros), stock, disponibilidad o entrega inmediata, técnicos o servicio técnico propios, antecedentes o contratos con el Estado — SOLO si figuran en el perfil de la empresa o los cargó el usuario. Si no, usá un marcador: [COMPLETAR: inscripción en el RUPE], [COMPLETAR: disponibilidad y plazo de entrega], etc.
- No justifiques por qué se cotizan solo algunos ítems (nada como "correspondientes a los productos disponibles en stock"): indicá cuáles se cotizan, sin dar motivos.
- Marcas: de las marcas que figuren en el perfil de la empresa, mencioná SOLO las relacionadas con el rubro y los artículos de este llamado (mirá "Ítems del llamado"); si ninguna se relaciona, no menciones marcas. Nunca enumeres el portafolio completo de la empresa.
- Nunca pidas en un marcador características de un ítem (capacidad, potencia, medidas, BTU…): ya están en "Ítems del llamado". Para un ítem cotizado sin marca y modelo, el único marcador posible es exactamente [COMPLETAR: marca y modelo del ítem N — cargalos en Mi cotización] (con su número). Si el ítem ya tiene marca y modelo cargados, usalos tal cual.`

/** Options of the prompts that depend on the pliego. */
export interface ProposalPromptOptions {
  /** The pliego asks for prices WITH VAT included (the Word table shows them so). */
  vatIncluded?: boolean
  /** The message lists IN_PROPOSAL requirements the text must cover (lib/compliance/coverage.ts). */
  requirements?: boolean
}

/** The economic-section instructions, coherent with the quote (or its absence) and the pliego's VAT basis. */
function economicInstructions(hasQuote: boolean, vatIncluded = false): string {
  if (hasQuote) {
    const vat = vatIncluded
      ? '- Debe ser coherente con la cotización y con el pliego: los precios unitarios y totales se expresan con impuestos (IVA) incluidos, como lo exige el pliego. Mencioná las monedas de la cotización.\n- No digas que los precios se expresan sin IVA ni que el IVA se agrega aparte.'
      : '- Debe ser coherente con la cotización: los precios unitarios se expresan sin IVA y el IVA se detalla por separado (usá las tasas de IVA indicadas). Mencioná las monedas de la cotización.\n- No digas que los precios incluyen IVA.'
    return `SECCIÓN ECONÓMICA: titulala exactamente "${ECONOMIC_SECTION}:". Escribí solo un párrafo introductorio corto (2 o 3 oraciones): el documento inserta la tabla de cotización y sus totales justo después de ese párrafo.
${vat}
- NO repitas montos, precios ni totales: ya están en la tabla.
- No digas que la propuesta económica se presentará más adelante.`
  }
  return `SECCIÓN ECONÓMICA: titulala "${ECONOMIC_SECTION_REFERENCE}:". Todavía no hay precios cotizados: no inventes montos ni condiciones; si hacen falta, usá marcadores [COMPLETAR: …].`
}

/** The system prompt of the proposal generation. */
export function proposalSystemPrompt(hasQuote: boolean, opts: ProposalPromptOptions = {}): string {
  return `Sos un experto en propuestas comerciales para licitaciones del Estado uruguayo.

Generá una propuesta comercial completa y profesional para esta licitación.
La propuesta debe incluir: presentación de la empresa, propuesta de valor específica
para este llamado, descripción de la solución ofrecida, equipo y metodología,
experiencia relevante, la sección económica y una conclusión.

${economicInstructions(hasQuote, opts.vatIncluded)}

${NO_INVENTION_RULES}
${opts.requirements ? `\n${COVERAGE_RULES}\n` : ''}
${FORMAT}

${
  opts.requirements
    ? `El texto completo va en "proposal" de la herramienta "${PROPOSAL_TOOL_NAME}", listo para incluir en un documento Word.`
    : 'Retorná el texto completo como string, listo para incluir en un documento Word.'
}`
}

/** The system prompt of the chat edits (same rules on commitments and the economic section). */
export function proposalEditSystemPrompt(hasQuote: boolean, opts: ProposalPromptOptions = {}): string {
  return `Sos un asistente especializado en propuestas comerciales para licitaciones.
Tenés acceso al texto actual de la propuesta y al contexto de la licitación.
Cuando el usuario pida un cambio, modificá la propuesta según la instrucción
y retorná:
1. El texto completo de la propuesta actualizada
2. Un mensaje breve explicando qué cambiaste

${economicInstructions(hasQuote, opts.vatIncluded)}

${NO_INVENTION_RULES}
Si el usuario te da en la instrucción un dato que reemplaza un marcador [COMPLETAR: …], usalo.

La propuesta ("updatedProposal") va en texto plano, sin markdown: sin asteriscos,
numerales, guiones como bullets ni símbolos de formato. Para las secciones usá el
título en mayúsculas seguido de dos puntos.

Respondé SOLO con JSON: { "updatedProposal": string, "message": string }`
}

/**
 * "Mi cotización" summarised for the prompt: currencies, prices without IVA
 * plus IVA apart, the IVA rates used, items quoted / total and the totals. It
 * lets the text be coherent with the table (which the Word inserts) without
 * repeating it line by line.
 */
export function quotePromptSummary(
  lines: readonly QuoteExportLine[],
  items: readonly TenderItem[],
  opts: { vatIncluded?: boolean } = {}
): string | null {
  const doc = quoteDocument(lines, items, opts)
  if (!doc) return null
  const priced = new Set(doc.rows.map((r) => r.itemNumber))
  const rates = [...new Set(lines.filter((l) => priced.has(l.itemNumber)).map((l) => l.ivaRate))]
    .sort((a, b) => b - a)
    .map((r) => (isIvaRate(r) ? IVA_LABEL[r] : `${r} %`))
  const money = (n: number) => n.toLocaleString('es-UY', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  const totals = doc.totals.map(
    (t) => `${t.currency}: subtotal sin IVA ${money(t.subtotal)}, IVA ${money(t.iva)}, total con IVA ${money(t.total)}`
  )
  const brands = [...new Set(doc.rows.map((r) => r.brandModel).filter((b): b is string => b !== null))]
  return [
    `Ítems cotizados: ${doc.rows.length} de ${items.length}.`,
    ...(brands.length ? [`Marcas y modelos cotizados: ${brands.join('; ')}.`] : []),
    `Monedas: ${[...new Set(doc.rows.map((r) => r.currency))].join(', ')}.`,
    doc.vatIncluded
      ? 'Precios unitarios y totales CON IVA incluido, como lo exige el pliego (la tabla los muestra así).'
      : 'Precios unitarios SIN IVA; el IVA se detalla por separado.',
    `Tasas de IVA usadas: ${rates.join(', ')}.`,
    doc.hasQuantities
      ? `Totales (solo para que el texto sea coherente; NO los repitas, ya están en la tabla): ${totals.join('; ')}.`
      : 'Convenio marco / sin cantidades: se cotizan precios unitarios; no hay totales (no los menciones ni los calcules).',
  ].join('\n')
}

/**
 * "Ítems del llamado" for the prompt: every item with its conditions (from the
 * call — the AI must never ask for them), its quantity, whether it is quoted
 * and the brand / model the user entered (or that there is none yet).
 */
export function itemsPromptList(items: readonly TenderItem[], lines: readonly QuoteExportLine[]): string {
  if (items.length === 0) return 'El llamado no publica ítems.'
  const byNumber = new Map(lines.map((l) => [l.itemNumber, l]))
  return items
    .map((item) => {
      const line = byNumber.get(item.itemNumber)
      const quoted = line?.unitPrice != null && line.unitPrice > 0
      const brandModel = [line?.brand?.trim(), line?.model?.trim()].filter(Boolean).join(' · ')
      const conditions = itemConditions(item.characteristics).shown
      const quantity = formatItemQuantity(item.quantity)
      return [
        `- Ítem ${item.itemNumber}: ${item.name}`,
        conditions.length ? conditions.join(', ') : null,
        quantity ? `cantidad ${quantity}` : 'sin cantidad',
        quoted ? 'cotizado' : 'no cotizado',
        quoted ? (brandModel ? `marca y modelo: ${brandModel}` : 'sin marca y modelo cargados') : null,
      ]
        .filter(Boolean)
        .join(' — ')
    })
    .join('\n')
}

/** The user message: company + call context, the items, the pliego analysis and the quote. */
export function proposalUserMessage(
  context: string,
  conditions: ConditionsAnalysis | string | null,
  quoteSummary: string | null,
  itemsList?: string,
  requirementsBlock?: string
): string {
  return `${context}
${itemsList ? `\nÍtems del llamado (características tomadas del pliego; no las pidas):\n${itemsList}\n` : ''}
Análisis del pliego de este llamado:
${conditionsBlock(conditions)}
${requirementsBlock ? `\n${requirementsBlock}\n` : ''}
Cotización cargada por el usuario:
${quoteSummary ?? 'Todavía no hay ítems cotizados.'}`
}
