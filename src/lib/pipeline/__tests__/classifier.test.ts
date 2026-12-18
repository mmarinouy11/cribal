// Run with: npm test (ts-node + Node's built-in test runner).

import assert from 'node:assert/strict'
import test from 'node:test'
import type { CompanyConfig } from '@prisma/client'
import { buildUserMessage, extractClassifications, SYSTEM_PROMPT, withNamedProductAngle } from '../classifier'
import type { TenderItemsForMatch } from '../keywordFilter'
import type { NormalizedTender } from '../normalizer'

function tender(overrides: Partial<NormalizedTender> = {}): NormalizedTender {
  return {
    tenderId: '1388719',
    opportunityId: 'arce|1388719',
    title: 'ADQUISICIÓN ARTÍCULOS DE ALMACENES - PAPELERIA',
    description: 'Según detalle',
    url: 'https://example.test/1388719',
    publicationDate: null,
    organismo: 'Hospital Maciel',
    tenderType: 'Licitación Abreviada',
    source: 'ARCE',
    ...overrides,
  }
}

const company = {
  companyName: 'RR Etiquetas',
  capabilities: ['etiquetas autoadhesivas'],
  relevantKeywords: ['etiquetas'],
  excludedProducts: [],
} as unknown as CompanyConfig

test('a generic tender gets its real items in the prompt payload', () => {
  const items = new Map<string, TenderItemsForMatch>([
    ['1388719', { itemNames: ['ETIQUETA AUTOADHESIVA DE VINILO'], articleCodes: ['100160', '122651'] }],
  ])
  const message = buildUserMessage([tender()], company, [], items)

  assert.ok(message.includes('"items"'))
  assert.ok(message.includes('ETIQUETA AUTOADHESIVA DE VINILO'))
  assert.ok(message.includes('100160'))
})

test('a non-generic tender payload is unchanged (no items field)', () => {
  const message = buildUserMessage([tender()], company, [], new Map())
  assert.ok(!message.includes('"items"'))
})

test('the items hint is capped to ~600 chars', () => {
  const manyNames = Array.from({ length: 40 }, (_, i) => `ARTICULO LARGO NUMERO ${i} CON TEXTO`)
  const items = new Map<string, TenderItemsForMatch>([
    ['1388719', { itemNames: manyNames, articleCodes: [] }],
  ])
  const message = buildUserMessage([tender()], company, [], items)
  // Find the items value and check it is bounded.
  const match = message.match(/"items":\s*"([^"]*)"/)
  assert.ok(match)
  assert.ok((match?.[1].length ?? 0) <= 600)
})

test('CRIBA2.4 prompt: a named product/brand is not excluded and opens the angle with the distributor check', () => {
  assert.match(SYSTEM_PROMPT, /"namedProduct"/)
  assert.match(SYSTEM_PROMPT, /do NOT score the tender down nor treat it as excluded/)
  assert.ok(SYSTEM_PROMPT.includes('Verificá si sos distribuidor o revendedor autorizado de <producto/marca>.'))
  // The tender (title + object) reaches the model as is, so it can see the brand.
  const message = buildUserMessage(
    [tender({ title: 'Licitación Abreviada 1647/2026 - Comando General del Ejército', description: 'Renovación de licencia de software SL Crimewall.' })],
    company,
    []
  )
  assert.ok(message.includes('SL Crimewall'))
})

test('CRIBA2.4 response: the named-product angle is prepended once, score and summary untouched', () => {
  const [r] = extractClassifications({
    classifications: [
      {
        opportunityId: 'arce|1394426',
        score: 7,
        category: 'Licencias de software',
        summary: 'Renovación de la licencia SL Crimewall; requiere ser revendedor de la marca.',
        recommendedPlay: 'Cotizá la renovación anual con soporte local.',
        namedProduct: 'SL Crimewall',
      },
    ],
  })
  assert.equal(r.result.score, 7)
  assert.equal(
    r.result.recommendedPlay,
    'Verificá si sos distribuidor o revendedor autorizado de SL Crimewall. Cotizá la renovación anual con soporte local.'
  )
  // Already opened by the model: not repeated.
  assert.equal(
    withNamedProductAngle('Verificá si sos distribuidor o revendedor autorizado de Fortinet. Ofrecé el bundle.', 'Fortinet'),
    'Verificá si sos distribuidor o revendedor autorizado de Fortinet. Ofrecé el bundle.'
  )
  // No named product, or not a fit (no angle): unchanged.
  assert.equal(withNamedProductAngle('Cotizá pan porteño.', ''), 'Cotizá pan porteño.')
  assert.equal(withNamedProductAngle('', 'Fortinet'), '')
  // An older response without the field still parses.
  const [old] = extractClassifications({ classifications: [{ opportunityId: 'arce|1', score: 5, category: 'x', summary: 's', recommendedPlay: 'Ofrecé.' }] })
  assert.equal(old.result.recommendedPlay, 'Ofrecé.')
})
