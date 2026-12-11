import type { Requirement } from '@/lib/tender-conditions/schema'
import type { Quoting } from '@/lib/tender-conditions/schema'
import { requirementHandling } from '@/lib/tender-conditions/requirements'
import { trustedValue } from '@/lib/tender-conditions/value-check'
import { CURRENCY_LABEL, VAT_LABEL } from '@/lib/tender-conditions/view'
import { quoteAppears } from '@/lib/tender-conditions/verify'
import { autoExcerpt, isAutoCheck } from '@/lib/tender-conditions/remap'

// The proposal covers the pliego's IN_PROPOSAL requirements (PROP1). The
// generator says which ones it covered, with a literal excerpt of its own
// text; the code keeps a requirement as covered only while that excerpt is
// still in the proposal (edits that remove it uncover it). The excerpt is kept
// as the requirement_checks row of that requirement (status DONE, note =
// excerpt). Pure, unit-tested.

export const PROPOSAL_TOOL_NAME = 'registrar_propuesta'

/** The requirements the proposal itself must state. */
export function proposalRequirements(requirements: readonly Requirement[]): Requirement[] {
  return requirements.filter((r) => requirementHandling(r) === 'IN_PROPOSAL')
}

/** The block of the user message: what the proposal must cover, with the pliego's words. */
export function requirementsPromptBlock(requirements: readonly Requirement[], quoting: Quoting | null): string {
  const lines: string[] = []
  const currency = trustedValue(quoting?.currency ?? null)
  const vat = trustedValue(quoting?.vatBasis ?? null)
  if (currency || vat) {
    lines.push(
      `Forma de cotizar que exige el pliego: ${[
        currency && `moneda ${CURRENCY_LABEL[currency.value].toLowerCase()}`,
        vat && VAT_LABEL[vat.value].toLowerCase(),
      ]
        .filter(Boolean)
        .join('; ')}.`
    )
  }
  if (requirements.length > 0) {
    lines.push('Requisitos del pliego que la propuesta debe cubrir con una declaración explícita (clave — requisito: detalle; cita del pliego):')
    for (const r of requirements) {
      lines.push(`- [${r.key}] ${r.title}${r.detail ? `: ${r.detail}` : ''} (pliego: "${r.citation.quote}")`)
    }
  }
  return lines.join('\n')
}

/** The instructions that go with the requirements block in the system prompt. */
export const COVERAGE_RULES = `REQUISITOS DEL PLIEGO (obligatorio cuando el mensaje los lista):
- Incluí una declaración explícita para CADA requisito listado en "Requisitos del pliego que la propuesta debe cubrir" (por ejemplo: "La instalación incluye todos los insumos necesarios, según lo exige el pliego."). No omitas ninguno.
- No inventes datos para cumplirlos: si una declaración necesita un dato que no está en las fuentes, usá [COMPLETAR: …].
- Registrá la propuesta con la herramienta "${PROPOSAL_TOOL_NAME}": "proposal" es el texto completo y "coverage" lista, por cada requisito que cubriste, su clave, la sección y un fragmento LITERAL corto (máximo 200 caracteres) copiado de tu propio texto donde lo cubrís.`

/** The tool input schema of the generation. */
export const PROPOSAL_TOOL_SCHEMA = {
  type: 'object',
  properties: {
    proposal: { type: 'string', minLength: 1, description: 'El texto completo de la propuesta, en texto plano.' },
    coverage: {
      type: 'array',
      description: 'Un elemento por requisito del pliego cubierto en el texto.',
      items: {
        type: 'object',
        properties: {
          requirementKey: { type: 'string', description: 'La clave entre corchetes del requisito.' },
          section: { type: 'string', description: 'Título de la sección donde se cubre.' },
          excerpt: { type: 'string', maxLength: 200, description: 'Fragmento literal de la propuesta donde se cubre.' },
        },
        required: ['requirementKey', 'section', 'excerpt'],
        additionalProperties: false,
      },
    },
  },
  required: ['proposal', 'coverage'],
  additionalProperties: false,
} as const

export interface CoverageEntry {
  requirementKey: string
  section: string
  excerpt: string
}

/** The generator's answer: the text and the coverage it claims (unknown shapes dropped). */
export function readProposalTool(input: unknown): { proposal: string; coverage: CoverageEntry[] } | null {
  if (typeof input !== 'object' || input === null) return null
  const obj = input as Record<string, unknown>
  const proposal = typeof obj.proposal === 'string' ? obj.proposal.trim() : ''
  if (!proposal) return null
  const coverage = (Array.isArray(obj.coverage) ? obj.coverage : []).flatMap((c): CoverageEntry[] => {
    if (typeof c !== 'object' || c === null) return []
    const e = c as Record<string, unknown>
    return typeof e.requirementKey === 'string' && typeof e.excerpt === 'string' && e.excerpt.trim()
      ? [{ requirementKey: e.requirementKey, section: typeof e.section === 'string' ? e.section : '', excerpt: e.excerpt.trim().slice(0, 1000) }]
      : []
  })
  return { proposal, coverage }
}

/**
 * Coverage the code accepts: the key is an IN_PROPOSAL requirement and the
 * excerpt is really in the text. One entry per key.
 */
export function verifiedCoverage(
  claimed: readonly CoverageEntry[],
  requirements: readonly Requirement[],
  proposal: string
): Map<string, CoverageEntry> {
  const keys = new Set(proposalRequirements(requirements).map((r) => r.key))
  const out = new Map<string, CoverageEntry>()
  for (const c of claimed) {
    if (keys.has(c.requirementKey) && !out.has(c.requirementKey) && quoteAppears(c.excerpt, proposal)) out.set(c.requirementKey, c)
  }
  return out
}

/**
 * The IN_PROPOSAL requirements covered by the CURRENT text: a DONE check
 * whose excerpt (note) is still in it. Null without a proposal.
 */
export function coveredKeys(
  requirements: readonly Requirement[],
  checks: readonly { requirementKey: string; status: string; note: string | null }[],
  proposalText: string | null
): string[] | null {
  if (!proposalText?.trim()) return null
  const keys = new Set(proposalRequirements(requirements).map((r) => r.key))
  return checks
    .filter(
      (c) =>
        keys.has(c.requirementKey) &&
        c.note !== null &&
        isAutoCheck(c, 'IN_PROPOSAL') &&
        quoteAppears(autoExcerpt(c.note), proposalText)
    )
    .map((c) => c.requirementKey)
}
