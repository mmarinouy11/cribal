// Run with: npm test (ts-node + Node's built-in test runner).

import assert from 'node:assert/strict'
import test from 'node:test'
import type { TenderItem } from '@/lib/scraper/arce-parser'
import type { QuoteExportLine } from '@/lib/quote/export'
import {
  itemsPromptList,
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
    assert.match(prompt, /No digas que la propuesta económica se presentará más adelante/)
    assert.match(prompt, /No digas que los precios incluyen IVA/)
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

// CD 126/2026 (Policía Caminera): the generated text said "Visuar Uruguay se
// encuentra debidamente registrada en el RUPE", "disponibles en stock con
// entrega inmediata" and "[COMPLETAR: marca, modelo y capacidad en BTU del ítem 1]".
test('CD 126/2026: no unsupported company claims, no justification of a partial quote, item markers ask only brand and model', () => {
  const prompt = proposalSystemPrompt(true)
  assert.match(NO_INVENTION_RULES, /inscripción en el RUPE, certificados al día \(DGI, BPS u otros\), stock, disponibilidad o entrega inmediata, técnicos o servicio técnico propios, antecedentes o contratos con el Estado — SOLO si figuran en el perfil de la empresa o los cargó el usuario/)
  assert.match(NO_INVENTION_RULES, /\[COMPLETAR: inscripción en el RUPE\]/)
  assert.match(NO_INVENTION_RULES, /No justifiques por qué se cotizan solo algunos ítems \(nada como "correspondientes a los productos disponibles en stock"\)/)
  assert.match(NO_INVENTION_RULES, /Nunca pidas en un marcador características de un ítem \(capacidad, potencia, medidas, BTU…\)/)
  assert.ok(NO_INVENTION_RULES.includes('[COMPLETAR: marca y modelo del ítem N — cargalos en Mi cotización]'))
  assert.match(NO_INVENTION_RULES, /Si el ítem ya tiene marca y modelo cargados, usalos tal cual/)
  assert.ok(prompt.includes(NO_INVENTION_RULES) && proposalEditSystemPrompt(true).includes(NO_INVENTION_RULES))

  // The items reach the prompt with their characteristics (so the BTU is never asked for)
  // and with the brand / model when the quote has them.
  const caminera: TenderItem[] = [
    {
      itemNumber: 1,
      name: 'EQUIPO DE AIRE ACONDICIONADO SPLIT',
      articleCode: '4472',
      quantity: '4,00 UNIDAD',
      unit: 'UNIDAD',
      characteristics: { Potencia: '18000 BTU / H' },
    },
    {
      itemNumber: 2,
      name: 'EQUIPO DE AIRE ACONDICIONADO SPLIT',
      articleCode: '4472',
      quantity: '2,00 UNIDAD',
      unit: 'UNIDAD',
      characteristics: { Potencia: '12000 BTU / H' },
    },
    { itemNumber: 3, name: 'INSTALACIÓN', articleCode: '10', quantity: '6,00 UNIDAD', unit: 'UNIDAD' },
  ]
  const quote: QuoteExportLine[] = [
    { itemNumber: 1, unitPrice: 21000, currency: 'UYU', ivaRate: 22, brand: null, model: null },
    { itemNumber: 2, unitPrice: 15000, currency: 'UYU', ivaRate: 22, brand: 'MIDEA', model: 'MSAF-12' },
  ]
  const list = itemsPromptList(caminera, quote)
  assert.equal(
    list,
    [
      '- Ítem 1: EQUIPO DE AIRE ACONDICIONADO SPLIT — Potencia 18.000 BTU/h — cantidad 4 UNIDAD — cotizado — sin marca y modelo cargados',
      '- Ítem 2: EQUIPO DE AIRE ACONDICIONADO SPLIT — Potencia 12.000 BTU/h — cantidad 2 UNIDAD — cotizado — marca y modelo: MIDEA · MSAF-12',
      '- Ítem 3: INSTALACIÓN — cantidad 6 UNIDAD — no cotizado',
    ].join('\n')
  )
  const message = proposalUserMessage('Empresa: Visuar Uruguay', null, quotePromptSummary(quote, caminera), list)
  assert.match(message, /Ítems del llamado \(características tomadas del pliego; no las pidas\):\n- Ítem 1: /)
  // The profile says nothing about RUPE or stock: nothing in the message asserts them.
  assert.doesNotMatch(message, /registrada en el RUPE|en stock|entrega inmediata/)
})

test('framework agreements: currencies come from the quoted items (there are no totals)', () => {
  const cm: TenderItem[] = [{ itemNumber: 1, name: 'ANAFE A GAS', articleCode: '26601', quantity: null, unit: null }]
  const summary = quotePromptSummary([{ itemNumber: 1, unitPrice: 4800, currency: 'UYU', ivaRate: 22, brand: null, model: null }], cm)
  assert.match(summary ?? '', /Monedas: UYU\./)
  assert.match(itemsPromptList(cm, []), /- Ítem 1: ANAFE A GAS — sin cantidad — no cotizado/)
})

// CD 126/2026 (aire acondicionado): the text named "Samsung, Philips, Dolce
// Gusto y GT Bicycles" — every brand of the profile, related or not.
test('CD 126/2026: only the profile brands related to the call (or none)', () => {
  assert.match(
    NO_INVENTION_RULES,
    /Marcas: de las marcas que figuren en el perfil de la empresa, mencioná SOLO las relacionadas con el rubro y los artículos de este llamado \(mirá "Ítems del llamado"\); si ninguna se relaciona, no menciones marcas\. Nunca enumeres el portafolio completo de la empresa\./
  )
  for (const prompt of [proposalSystemPrompt(true), proposalSystemPrompt(false), proposalEditSystemPrompt(true)]) {
    assert.ok(prompt.includes(NO_INVENTION_RULES))
  }
  // The model gets what it needs to decide: the profile and the call's articles side by side.
  const aires: TenderItem[] = [
    {
      itemNumber: 1,
      name: 'EQUIPO DE AIRE ACONDICIONADO SPLIT',
      articleCode: '4472',
      quantity: '4,00 UNIDAD',
      unit: 'UNIDAD',
      characteristics: { Potencia: '18000 BTU / H' },
    },
  ]
  const message = proposalUserMessage(
    'Empresa: Visuar Uruguay\nDiferenciadores: representantes de Samsung, Philips, Dolce Gusto y GT Bicycles',
    null,
    null,
    itemsPromptList(aires, [])
  )
  assert.match(message, /Samsung, Philips, Dolce Gusto y GT Bicycles/)
  assert.match(message, /- Ítem 1: EQUIPO DE AIRE ACONDICIONADO SPLIT — Potencia 18\.000 BTU\/h/)
})
