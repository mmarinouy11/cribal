import { characteristicsLabel } from '@/lib/market/award-matching'
import type { TenderItem } from '@/lib/scraper/arce-parser'
import { DOCUMENT_KIND_LABEL, type DocumentKind } from './document-kind'

// The prompt of the structured extraction (pure, tested). It asks only for the
// OBJECTIVE conditions of the call: nothing about any company's fit or risks
// (that stays per company). Every fact needs a literal citation; anything the
// documents do not say is null.

export const CONDITIONS_TOOL_NAME = 'registrar_condiciones'
/** Second call: how to quote and the key dates (their own small schema). */
export const QUOTING_TOOL_NAME = 'report_quoting'
/** Third call: only the requirements (their own minimal schema). */
export const REQUIREMENTS_TOOL_NAME = 'report_requirements'
/** Repair only: the particulars alone. */
export const PARTICULARS_TOOL_NAME = 'report_particulars'

/** Characters of document text sent to the model, in total (pliego first). */
export const DOCUMENTS_BUDGET = 120_000

export interface SourceDocument {
  name: string
  url: string
  text: string
  /** Text per page (PDF), for citations with a page number; null otherwise. */
  pages: string[] | null
  /** What the document is (by name, corrected by content); absent = unknown. */
  kind?: DocumentKind
}

export const CONDITIONS_SYSTEM = `Extraés las condiciones OBJETIVAS de un llamado de compras del Estado uruguayo a partir de sus documentos (pliego, anexos, aclaraciones). Se registran en pasos, cada uno con su herramienta: "${CONDITIONS_TOOL_NAME}" (resumen breve, particularidades, criterios de evaluación), "${QUOTING_TOOL_NAME}" (cómo cotizar y fechas clave) y "${REQUIREMENTS_TOOL_NAME}" (la lista de requisitos para presentarse). Cada mensaje indica cuál usar.

REGLAS (obligatorias):
- Solo lo que dicen los documentos. Todo dato desconocido va null; nunca inventes ni completes con lo "habitual".
- Formato de las herramientas: "requirements", "particulars" y "evaluationCriteria" son arrays JSON y "quoting" y "dates" son objetos JSON (nunca un texto con JSON adentro). Un campo de "quoting" o "dates" sin dato es null entero, nunca { "value": null, … }.
- Cada dato lleva una cita: "document" es el nombre EXACTO del documento (tal como aparece en "=== DOCUMENTO: … ==="), "page" el número de "[Página N]" donde está (null si el documento no tiene páginas marcadas) y "quote" un fragmento LITERAL copiado del documento, corto (máximo 300 caracteres), sin parafrasear.
- No evalúes a ninguna empresa: nada de encaje, riesgos ni recomendaciones para un oferente.
- "exclusionary" es true solo si el documento dice expresamente que no cumplir el requisito descalifica la oferta (ej.: "será causal de rechazo", "no será considerada"). "mandatory" indica si es obligatorio u opcional.
- Fechas y horas en hora de pared de Montevideo: "YYYY-MM-DDTHH:mm" (o "YYYY-MM-DD" si no hay hora).
- Si el documento no indica una fecha concreta, el valor es null; no la deduzcas de otra fecha. La cita de una fecha o de un número debe contener ese mismo dato.
- "handling" de cada requisito: IN_PROPOSAL si se cumple con una declaración o un dato dentro de la propuesta (cumplimiento técnico, normas, plazos, forma de cotizar, la oferta misma); EXTERNAL si es una gestión fuera del documento (visitas, RUPE, certificados, garantías, muestras, subir al portal, firmar); DATA si es un dato de la empresa que hay que cargar.
- "category" COTIZACION: requisitos sobre cómo cotizar (moneda, base de IVA o impuestos, precio unitario y total, cotización parcial o total de los ítems, rango de precios, cantidad mínima, campos de marca / modelo / resumen a completar al cotizar). Adjuntar, presentar o firmar un documento (la oferta en PDF, membretada, firmada) es DOCUMENTO, no COTIZACION, aunque mencione el precio.
- "particulars" nunca repite un requisito, la forma de cotizar ni una fecha: si algo es exigible, va SOLO como requisito.
- "key" de cada requisito: un slug estable en minúsculas con guiones que describa el requisito (ej. "garantia-mantenimiento-oferta", "certificado-rupe").
- quoting.currency: "UYU", "USD" o "ANY" (si admite cualquiera); vatBasis: "SIN_IVA", "CON_IVA" o "DESGLOSADO" (precio e IVA por separado).
- Cada dato vive en UN solo lugar. "overview": 2 o 3 oraciones con el objeto y el alcance; sin fechas, montos, ítems ni cantidades, moneda o IVA, documentos a presentar ni criterios de evaluación. "particulars": solo lo que no cabe en fechas, cotización, requisitos ni criterios (zonas o lugares de entrega o instalación, plazos de entrega por grupo o cantidad, ajuste de precios, descuentos por volumen, forma de pago), cada uno con su cita; nunca tablas de ítems (los ítems ya están en el llamado).`

function kindLine(kind: DocumentKind | undefined): string {
  if (!kind) return ''
  if (kind === 'ACTA_APERTURA') return '[Tipo: Acta de apertura — registra la apertura ya realizada; no fija condiciones del llamado]\n'
  return `[Tipo: ${DOCUMENT_KIND_LABEL[kind]}]\n`
}

function documentBlock(doc: SourceDocument, budget: number): { text: string; used: number; truncated: boolean } {
  const body = doc.pages ? doc.pages.map((p, i) => `[Página ${i + 1}]\n${p}`).join('\n') : doc.text
  const truncated = body.length > budget
  const text = truncated ? body.slice(0, Math.max(0, budget)) : body
  return {
    text: `=== DOCUMENTO: ${doc.name} ===\n${kindLine(doc.kind)}${text}${truncated ? '\n[… documento recortado por longitud …]' : ''}`,
    used: text.length,
    truncated,
  }
}

/** The user message: the call (title, organism, items) and its documents within the budget. */
export function buildConditionsMessage(
  call: { title: string; organismo: string | null; items: readonly TenderItem[] },
  docs: readonly SourceDocument[],
  budget = DOCUMENTS_BUDGET
): string {
  const items = call.items.length
    ? call.items
        .map((i) => {
          const chars = characteristicsLabel(i.characteristics, 8)
          return `- Ítem ${i.itemNumber}: ${i.name}${chars ? ` — ${chars}` : ''}`
        })
        .join('\n')
    : 'No publicados.'
  let left = budget
  const blocks: string[] = []
  for (const doc of docs) {
    if (left <= 0) {
      blocks.push(`=== DOCUMENTO: ${doc.name} ===\n[… no incluido por longitud …]`)
      continue
    }
    const block = documentBlock(doc, left)
    left -= block.used
    blocks.push(block.text)
  }
  return `Llamado: ${call.title}
Organismo: ${call.organismo ?? 'No especificado'}

Ítems del llamado:
${items}

Documentos:
${blocks.join('\n\n')}`
}

/** The user turn of the first call. */
export const CONDITIONS_INSTRUCTION = `Registrá con "${CONDITIONS_TOOL_NAME}" el resumen breve (overview), las particularidades y los criterios de evaluación de este llamado.`

/** The user turn of the quoting call. */
export const QUOTING_INSTRUCTION = `Registrá con "${QUOTING_TOOL_NAME}" cómo se cotiza este llamado (moneda, base de IVA, cotización parcial, precio máximo, ajuste de precios) y sus fechas clave. "quoting" y "dates" son objetos JSON; un campo sin dato es null.`

/** The user turn of the second call. */
export const REQUIREMENTS_INSTRUCTION = `Registrá con "${REQUIREMENTS_TOOL_NAME}" TODOS los requisitos para presentar oferta (documentación, garantías, visitas, muestras, requisitos técnicos, normas, trámites administrativos). "requirements" es un array JSON de objetos; [] solo si los documentos no piden nada.`
