import type { ConditionsAnalysis } from '@/lib/conditions'
import { characteristicsLabel, type ReferenceStats } from './award-matching'
import { refineItemMarket, type ItemMarket } from './analysis-doc'
import { genericReferences, genericReferenceText, type GenericReference } from './generic-reference'

// Prompt of the market AI analysis (pure, so it can be tested). It carries only
// public tender and award data, plus the opportunity's own pliego analysis when
// one exists — never other company data.

/** Reference lines listed per item block. */
export const MAX_REFERENCES_PER_ITEM = 8

export interface SummaryCompetitor {
  name: string
  timesWon: number
  timesParticipated: number
  organisms: string[]
}

export interface SummaryPromptInput {
  title: string
  organismo: string
  items: ItemMarket[]
  competitors: SummaryCompetitor[]
  /**
   * The pliego conditions: the shared extraction already as text, or the
   * opportunity's earlier analysis parsed; null when the pliego was not analysed.
   */
  conditions: ConditionsAnalysis | string | null
}

export const SUMMARY_SYSTEM = `Sos un analista de inteligencia de mercado para licitaciones del Estado uruguayo.
Analizás precios históricos de adjudicaciones, ítem por ítem, para ayudar a preparar ofertas competitivas.

Respondé SOLO en español. Sé concreto y accionable. Los precios son unitarios SIN IVA.`

export function money(n: number, currency: string): string {
  return `${currency} ${n.toLocaleString('es-UY', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

function day(iso: string | null): string {
  if (!iso) return 'sin fecha'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return 'sin fecha'
  return `${String(d.getUTCDate()).padStart(2, '0')}/${String(d.getUTCMonth() + 1).padStart(2, '0')}/${d.getUTCFullYear()}`
}

function statsText(ref: ReferenceStats): string {
  return `mediana ${money(ref.median, ref.currency)} por ${ref.unit}, última ${money(ref.last.price, ref.currency)} (${day(
    ref.last.date
  )}), rango ${money(ref.min, ref.currency)} – ${money(ref.max, ref.currency)}, ${ref.n} precios`
}

function itemBlock(m: ItemMarket, generic: GenericReference | undefined): string {
  const outliers = new Set(m.outliers ?? [])
  const chars = characteristicsLabel(m.item.characteristics)
  const lines = [`- Ítem ${m.item.itemNumber}: ${m.item.name}${chars ? ` (${chars})` : ''} — cantidad ${m.item.quantity ?? 'sin dato'}`]

  if (m.reference) {
    lines.push(`  Referencia (mismas características, sin atípicos): ${statsText(m.reference)}`)
  } else {
    lines.push('  Sin adjudicaciones con las mismas características.')
  }
  lines.push(`  Precios atípicos excluidos de la referencia: ${outliers.size}`)
  if (generic) {
    lines.push(
      `  ATENCIÓN — ${genericReferenceText(generic)} No recomiendes precios distintos para esos ítems sobre esta misma base sin aclararlo.`
    )
  }
  if (m.sameArticleReference) {
    lines.push(
      `  Mismo artículo con otras características (no comparable directo): mediana ${money(
        m.sameArticleReference.median,
        m.sameArticleReference.currency
      )}, ${m.sameArticleReference.n} precios`
    )
  }

  const refs = m.exact
    .map((line, i) => ({ line, i }))
    .filter(({ i }) => !outliers.has(i))
    .slice(0, MAX_REFERENCES_PER_ITEM)
  if (refs.length > 0) {
    lines.push('  Compras de referencia (no son este llamado):')
    for (const { line } of refs) {
      const price = line.unitPriceNoTax != null ? money(line.unitPriceNoTax, line.currency) : 'sin precio'
      const variation = line.variation
        ? ` — lo que ofreció el adjudicatario en esa compra de referencia: "${line.variation}"`
        : ''
      lines.push(
        `    · Compra ${line.awardId} (${line.organismo ?? 'organismo sin dato'}, ${day(line.date)}): ${price} por ${
          line.unit ?? 'unidad sin dato'
        }${variation}`
      )
    }
  }
  return lines.join('\n')
}

/** The pliego analysis as prompt text (shared with the proposal prompt). */
export function conditionsBlock(c: ConditionsAnalysis | string | null): string {
  if (!c) return 'No hay análisis del pliego de este llamado. No afirmes qué incluye o exige el pliego.'
  if (typeof c === 'string') return c
  const parts = [`Resumen: ${c.resumenGeneral}`]
  if (c.plazoEjecucion) parts.push(`Plazo de ejecución: ${c.plazoEjecucion}`)
  if (c.garantias) parts.push(`Garantías: ${c.garantias}`)
  if (c.experienciaMinima) parts.push(`Experiencia mínima: ${c.experienciaMinima}`)
  if (c.certificaciones.length) parts.push(`Certificaciones: ${c.certificaciones.join('; ')}`)
  if (c.restricciones.length) parts.push(`Restricciones: ${c.restricciones.join('; ')}`)
  if (c.criterioEvaluacion) parts.push(`Criterio de evaluación: ${c.criterioEvaluacion}`)
  return parts.join('\n')
}

export const SUMMARY_RULES = `REGLAS (obligatorias):
- Compará siempre por ítem y por unidad; nunca mezcles monedas ni unidades. Si un ítem no tiene referencias, decilo.
- Las referencias ya excluyen los precios atípicos; no los uses ni los reintroduzcas.
- Si un ítem dice "Referencia genérica", su referencia es la misma base que la de los ítems que nombra: no recomiendes precios distintos para ellos a partir de esa base sin aclarar que las adjudicaciones no informan la característica que los diferencia.
- Las variaciones ("lo que ofreció el adjudicatario en esa compra de referencia") describen ESAS compras pasadas, nunca el pliego de este llamado.
- Solo podés decir qué incluye o exige este llamado si figura en "Análisis del pliego de este llamado". Si no figura, no lo afirmes.
- Si una referencia incluye servicios o accesorios según su variación (por ejemplo instalación), podés mencionarlo como característica de ESA referencia, no de este llamado.
- No especules sobre por qué un oferente ganó o perdió, ni inventes causas de la dispersión de precios.`

export const SUMMARY_FORMAT = `FORMATO: markdown GFM válido.
- NO empieces con un título "#" ni "##" (la tarjeta ya tiene título). Para las secciones usá "###" o texto en negrita.
- Si usás una tabla, que sea GFM válida: fila de encabezado, fila separadora "|---|---|" con una celda por columna, y la misma cantidad de columnas en cada fila.
- No uses HTML.`

/** The user message of the AI analysis. */
export function buildMarketSummaryPrompt(input: SummaryPromptInput): string {
  // Stats always without outliers, also for documents stored before the rule.
  const refined = input.items.map(refineItemMarket)
  const generic = genericReferences(refined)
  const items = refined.map((m) => itemBlock(m, generic.get(m.item.itemNumber))).join('\n')
  const competitors = input.competitors
    .slice(0, 8)
    .map((c) => `- ${c.name}: ganó ${c.timesWon} de ${c.timesParticipated}, organismos: ${c.organisms.slice(0, 3).join(', ')}`)
    .join('\n')

  return `Licitación: ${input.title}
Organismo: ${input.organismo}

Análisis del pliego de este llamado:
${conditionsBlock(input.conditions)}

Referencias de precio por ítem (adjudicaciones recientes del mismo artículo, en otras compras):
${items || 'Sin ítems.'}

Proveedores que ganaron estos artículos:
${competitors || 'Sin datos.'}

${SUMMARY_RULES}

Generá un análisis con:
1. Lectura de precios por ítem (dónde hay referencia sólida y dónde no)
2. Principales competidores y qué ofrecieron en las compras de referencia
3. Estrategia de precio recomendada por ítem
4. Riesgos o advertencias

Máximo 450 palabras.

${SUMMARY_FORMAT}`
}
