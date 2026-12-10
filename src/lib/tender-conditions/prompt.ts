import { characteristicsLabel } from '@/lib/market/award-matching'
import type { TenderItem } from '@/lib/scraper/arce-parser'

// The prompt of the structured extraction (pure, tested). It asks only for the
// OBJECTIVE conditions of the call: nothing about any company's fit or risks
// (that stays per company). Every fact needs a literal citation; anything the
// documents do not say is null.

export const CONDITIONS_TOOL_NAME = 'registrar_condiciones'

/** Characters of document text sent to the model, in total (pliego first). */
export const DOCUMENTS_BUDGET = 120_000

export interface SourceDocument {
  name: string
  url: string
  text: string
  /** Text per page (PDF), for citations with a page number; null otherwise. */
  pages: string[] | null
}

export const CONDITIONS_SYSTEM = `Extraés las condiciones OBJETIVAS de un llamado de compras del Estado uruguayo a partir de sus documentos (pliego, anexos, aclaraciones). Registrá el resultado con la herramienta "${CONDITIONS_TOOL_NAME}".

REGLAS (obligatorias):
- Solo lo que dicen los documentos. Todo dato desconocido va null; nunca inventes ni completes con lo "habitual".
- Formato de la herramienta: "requirements" y "evaluationCriteria" son arrays JSON (nunca un texto con JSON adentro). Un campo de "quoting" o "dates" sin dato es null entero, nunca { "value": null, … }.
- Cada dato lleva una cita: "document" es el nombre EXACTO del documento (tal como aparece en "=== DOCUMENTO: … ==="), "page" el número de "[Página N]" donde está (null si el documento no tiene páginas marcadas) y "quote" un fragmento LITERAL copiado del documento, corto (máximo 300 caracteres), sin parafrasear.
- No evalúes a ninguna empresa: nada de encaje, riesgos ni recomendaciones para un oferente.
- "exclusionary" es true solo si el documento dice expresamente que no cumplir el requisito descalifica la oferta (ej.: "será causal de rechazo", "no será considerada"). "mandatory" indica si es obligatorio u opcional.
- Fechas y horas en hora de pared de Montevideo: "YYYY-MM-DDTHH:mm" (o "YYYY-MM-DD" si no hay hora).
- "key" de cada requisito: un slug estable en minúsculas con guiones que describa el requisito (ej. "garantia-mantenimiento-oferta", "certificado-rupe").
- quoting.currency: "UYU", "USD" o "ANY" (si admite cualquiera); vatBasis: "SIN_IVA", "CON_IVA" o "DESGLOSADO" (precio e IVA por separado).
- summaryMd: resumen legible en markdown GFM, sin título inicial ("#"/"##"), con lo esencial para preparar la oferta.`

function documentBlock(doc: SourceDocument, budget: number): { text: string; used: number; truncated: boolean } {
  const body = doc.pages ? doc.pages.map((p, i) => `[Página ${i + 1}]\n${p}`).join('\n') : doc.text
  const truncated = body.length > budget
  const text = truncated ? body.slice(0, Math.max(0, budget)) : body
  return {
    text: `=== DOCUMENTO: ${doc.name} ===\n${text}${truncated ? '\n[… documento recortado por longitud …]' : ''}`,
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
