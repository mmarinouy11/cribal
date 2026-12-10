// Run with: npm test (ts-node + Node's built-in test runner).

import assert from 'node:assert/strict'
import test from 'node:test'
import type { TenderItem } from '@/lib/scraper/arce-parser'
import type { QuoteExportLine } from '@/lib/quote/export'
import {
  NO_INVENTION_RULES,
  proposalEditSystemPrompt,
  proposalSystemPrompt,
  proposalUserMessage,
  quotePromptSummary,
} from '../prompt'

const items: TenderItem[] = [
  { itemNumber: 1, name: 'EQUIPO SPLIT 18.000 BTU', articleCode: '4472', quantity: '7,00 UNIDAD', unit: 'UNIDAD' },
  { itemNumber: 2, name: 'EQUIPO SPLIT 12.000 BTU', articleCode: '4472', quantity: '2,00 UNIDAD', unit: 'UNIDAD' },
  { itemNumber: 3, name: 'INSTALACIÓN', articleCode: '10', quantity: '1,00 UNIDAD', unit: 'UNIDAD' },
]
const lines: QuoteExportLine[] = [
  { itemNumber: 1, unitPrice: 19000, currency: 'UYU', ivaRate: 22, brand: null, model: null },
  { itemNumber: 2, unitPrice: 12500, currency: 'UYU', ivaRate: 10, brand: null, model: null },
  { itemNumber: 3, unitPrice: null, currency: 'UYU', ivaRate: 22, brand: null, model: null },
]

test('the quote summary: items quoted, currencies, prices without IVA, rates used and totals', () => {
  const summary = quotePromptSummary(lines, items)
  assert.equal(
    summary,
    [
      'Ítems cotizados: 2 de 3.',
      'Monedas: UYU.',
      'Precios unitarios SIN IVA; el IVA se detalla por separado.',
      'Tasas de IVA usadas: 22 %, 10 %.',
      'Totales (solo para que el texto sea coherente; NO los repitas, ya están en la tabla): UYU: subtotal sin IVA 158.000,00, IVA 31.760,00, total con IVA 189.760,00.',
    ].join('\n')
  )
  assert.equal(quotePromptSummary([lines[2]], items), null)
})

test('with a quote: "PROPUESTA ECONÓMICA", a short intro coherent with it, no amounts', () => {
  for (const prompt of [proposalSystemPrompt(true), proposalEditSystemPrompt(true)]) {
    assert.match(prompt, /titulala exactamente "PROPUESTA ECONÓMICA:"/)
    assert.match(prompt, /los precios unitarios se expresan sin IVA y el IVA se detalla por separado/)
    assert.match(prompt, /NO repitas montos, precios ni totales/)
    assert.match(prompt, /No digas que la propuesta económica se presentará más adelante ni que los precios incluyen IVA/)
    assert.ok(!prompt.includes('REFERENCIAL'))
  }
})

test('without a quote: the referential section, no invented amounts', () => {
  const prompt = proposalSystemPrompt(false)
  assert.match(prompt, /titulala "PROPUESTA ECONÓMICA REFERENCIAL:"/)
  assert.ok(!prompt.includes('NO repitas montos'))
})

test('the user message carries the pliego analysis and the quote', () => {
  const message = proposalUserMessage('Empresa: Clima SA', null, quotePromptSummary(lines, items))
  assert.match(message, /^Empresa: Clima SA/)
  assert.match(message, /Análisis del pliego de este llamado:\nNo hay análisis del pliego/)
  assert.match(message, /Cotización cargada por el usuario:\nÍtems cotizados: 2 de 3\./)
  assert.match(proposalUserMessage('x', null, null), /Todavía no hay ítems cotizados\./)
})

test('commitments and figures only from the profile, the pliego or the user; otherwise [COMPLETAR: …]', () => {
  for (const prompt of [proposalSystemPrompt(true), proposalSystemPrompt(false), proposalEditSystemPrompt(true)]) {
    assert.ok(prompt.includes(NO_INVENTION_RULES))
  }
  assert.match(NO_INVENTION_RULES, /Plazos de entrega o ejecución, garantías, formas y plazos de pago, mantenimiento de oferta, marcas representadas, años de trayectoria, certificaciones/)
  assert.match(NO_INVENTION_RULES, /\(a\) el perfil de la empresa, \(b\) el análisis del pliego de este llamado, o \(c\) los datos cargados por el usuario/)
  assert.match(NO_INVENTION_RULES, /"según lo establecido en el pliego"/)
  assert.match(NO_INVENTION_RULES, /\[COMPLETAR: plazo de entrega\], \[COMPLETAR: garantía ofrecida\]/)
  assert.match(NO_INVENTION_RULES, /Nunca inventes un valor/)
  assert.match(proposalEditSystemPrompt(true), /reemplaza un marcador \[COMPLETAR: …\], usalo/)
})

test('quoted brands reach the prompt (the only source for "marcas representadas")', () => {
  const withBrand = lines.map((l) => (l.itemNumber === 1 ? { ...l, brand: 'MIDEA', model: 'MSAF-18' } : l))
  assert.match(quotePromptSummary(withBrand, items) ?? '', /Marcas y modelos cotizados: MIDEA · MSAF-18\./)
})
