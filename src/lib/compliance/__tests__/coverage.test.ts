import assert from 'node:assert/strict'
import test from 'node:test'
import type { Quoting, Requirement } from '@/lib/tender-conditions/schema'
import type { TenderItem } from '@/lib/scraper/arce-parser'
import { proposalSystemPrompt, proposalEditSystemPrompt, proposalUserMessage, quotePromptSummary } from '@/lib/proposal/prompt'
import {
  coveredKeys,
  PROPOSAL_TOOL_NAME,
  PROPOSAL_TOOL_SCHEMA,
  proposalRequirements,
  readProposalTool,
  requirementsPromptBlock,
  verifiedCoverage,
} from '../coverage'

const cite = (quote: string) => ({ document: 'pliego.pdf', page: 1, quote })
const req = (over: Partial<Requirement> & Pick<Requirement, 'key' | 'title' | 'category'>): Requirement => ({
  detail: null,
  mandatory: true,
  exclusionary: false,
  dueAt: null,
  citation: cite('cita'),
  ...over,
})

/** CD 126/2026 (1390749, Policía Caminera). */
const REQUIREMENTS: Requirement[] = [
  req({
    key: 'instalacion-insumos',
    title: 'Instalación con todos los insumos',
    category: 'TECNICO',
    detail: 'La instalación incluye todos los insumos necesarios.',
    citation: cite('Los equipos se entregarán instalados, incluyendo todos los insumos necesarios'),
  }),
  req({ key: 'norma-tecnica-2-2019', title: 'Norma Técnica 2/2019', category: 'NORMA', citation: cite('Norma Técnica 2/2019') }),
  req({ key: 'rupe', title: 'Inscripción en RUPE', category: 'ADMINISTRATIVO', exclusionary: true }),
  req({ key: 'visita', title: 'Visita al lugar', category: 'VISITA', mandatory: false }),
]
const QUOTING: Quoting = {
  currency: { value: 'UYU', citation: cite('Las cotizaciones se harán en MONEDA NACIONAL') },
  vatBasis: { value: 'CON_IVA', citation: cite('con IMPUESTOS INCLUIDOS, y precio TOTAL CON IMPUESTOS') },
  partialItemsAllowed: null,
  maxPrice: null,
  priceAdjustment: null,
}
const items: TenderItem[] = [
  { itemNumber: 1, name: 'AIRE ACONDICIONADO SPLIT 12000 BTU', articleCode: '1', quantity: '4,00 UNIDAD', unit: 'UNIDAD' },
]
const quoteLines = [{ itemNumber: 1, unitPrice: 20000, currency: 'UYU', ivaRate: 22, brand: 'Midea', model: 'X12' }]

test('CD 126 prompt: every IN_PROPOSAL requirement with the pliego\'s words, and prices WITH taxes', () => {
  const inProposal = proposalRequirements(REQUIREMENTS)
  assert.deepEqual(inProposal.map((r) => r.key), ['instalacion-insumos', 'norma-tecnica-2-2019'])
  const block = requirementsPromptBlock(inProposal, QUOTING)
  assert.match(block, /Forma de cotizar que exige el pliego: moneda pesos uruguayos; precios con iva incluido\./)
  assert.match(
    block,
    /- \[instalacion-insumos\] Instalación con todos los insumos: La instalación incluye todos los insumos necesarios\. \(pliego: "Los equipos se entregarán instalados, incluyendo todos los insumos necesarios"\)/
  )
  assert.doesNotMatch(block, /RUPE|Visita/) // external requirements are not the text's job

  const summary = quotePromptSummary(quoteLines, items, { vatIncluded: true }) ?? ''
  assert.match(summary, /Precios unitarios y totales CON IVA incluido, como lo exige el pliego/)
  assert.doesNotMatch(summary, /SIN IVA/)
  const message = proposalUserMessage('Empresa: Frío Sur', null, summary, undefined, block)
  assert.match(message, /Requisitos del pliego que la propuesta debe cubrir/)

  const system = proposalSystemPrompt(true, { vatIncluded: true, requirements: true })
  assert.match(system, /los precios unitarios y totales se expresan con impuestos \(IVA\) incluidos, como lo exige el pliego/)
  assert.match(system, /No digas que los precios se expresan sin IVA/)
  assert.doesNotMatch(system, /los precios unitarios se expresan sin IVA/)
  assert.match(system, /Incluí una declaración explícita para CADA requisito listado/)
  assert.match(system, /si una declaración necesita un dato que no está en las fuentes, usá \[COMPLETAR: …\]/)
  assert.match(system, new RegExp(`herramienta "${PROPOSAL_TOOL_NAME}"`))
  assert.deepEqual([...PROPOSAL_TOOL_SCHEMA.required], ['proposal', 'coverage'])
  // The edit prompt keeps the VAT basis too.
  assert.match(proposalEditSystemPrompt(true, { vatIncluded: true }), /con impuestos \(IVA\) incluidos/)
  // Without VAT included: as before.
  assert.match(proposalSystemPrompt(true), /los precios unitarios se expresan sin IVA/)
  assert.doesNotMatch(proposalSystemPrompt(true), /REQUISITOS DEL PLIEGO/)
})

const PROPOSAL = `PROPUESTA TÉCNICA:
Los equipos se entregan instalados. La instalación incluye todos los insumos necesarios, según lo exige el pliego.
PROPUESTA ECONÓMICA:
Los precios se expresan con impuestos incluidos.`

test('coverage is accepted only for IN_PROPOSAL keys whose excerpt is really in the text', () => {
  const read = readProposalTool({
    proposal: PROPOSAL,
    coverage: [
      { requirementKey: 'instalacion-insumos', section: 'PROPUESTA TÉCNICA', excerpt: 'La instalación incluye todos los insumos necesarios' },
      // Claimed, but the text never mentions the norm.
      { requirementKey: 'norma-tecnica-2-2019', section: 'PROPUESTA TÉCNICA', excerpt: 'cumple la Norma Técnica 2/2019' },
      { requirementKey: 'rupe', section: 'x', excerpt: 'Los equipos se entregan instalados' }, // external: not the text's job
      { requirementKey: 'inventada', section: 'x', excerpt: 'Los equipos' },
      { section: 'x' },
    ],
  })
  assert.ok(read)
  assert.equal(read.coverage.length, 4)
  const covered = verifiedCoverage(read.coverage, REQUIREMENTS, read.proposal)
  assert.deepEqual([...covered.keys()], ['instalacion-insumos'])
  assert.equal(readProposalTool({ proposal: '  ' }), null)
  assert.equal(readProposalTool('texto'), null)
})

test('the current text decides: an edit that removes the excerpt uncovers the requirement', () => {
  const checks = [
    { requirementKey: 'instalacion-insumos', status: 'DONE', note: 'La instalación incluye todos los insumos necesarios' },
    { requirementKey: 'rupe', status: 'DONE', note: null },
  ]
  assert.deepEqual(coveredKeys(REQUIREMENTS, checks, PROPOSAL), ['instalacion-insumos'])
  const edited = PROPOSAL.replace('La instalación incluye todos los insumos necesarios, según lo exige el pliego.', '')
  assert.deepEqual(coveredKeys(REQUIREMENTS, checks, edited), [])
  assert.equal(coveredKeys(REQUIREMENTS, checks, null), null)
})
