// Run with: npm test (ts-node + Node's built-in test runner).
//
// Convenio Marco 7/2026 UACM - ARCE "Adquisición de Electrodomésticos": items
// without quantities ("Moneda: Pesos Uruguayos" instead of "Cantidad:").

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import JSZip from 'jszip'
import { Packer } from 'docx'
import type { TenderItem } from '@/lib/scraper/arce-parser'
import { buildProposalDocument } from '@/lib/export/proposal-docx'
import { isFrameworkAgreement } from '@/lib/opportunities/framework'
import { quotePromptSummary } from '@/lib/proposal/prompt'
import { quoteDocument, type QuoteExportLine } from '../export'
import { defaultQuoteCurrency, formatPct, itemQuantity, quoteTotals, type QuoteReference } from '../quote'

const items: TenderItem[] = JSON.parse(
  readFileSync(join(__dirname, '..', '..', 'market', '__tests__', 'fixtures', 'cm-7-2026-items.json'), 'utf8')
)

const ref = (median: number): QuoteReference => ({
  currency: 'UYU',
  unit: 'UNIDAD',
  median,
  n: 5,
  low: median * 0.9,
  high: median * 1.1,
  usualRange: true,
})

const line = (itemNumber: number, unitPrice: number | null, ivaRate = 22): QuoteExportLine => ({
  itemNumber,
  unitPrice,
  currency: 'UYU',
  ivaRate,
  brand: null,
  model: null,
})

// Anafe −4 %, aspiradora +2 %, estufa −10,6 %; jarra priced without reference.
const lines = [line(1, 4800), line(4, 10200), line(23, 2235), line(59, 1500, 10), line(63, null)]
const references = new Map<number, QuoteReference | null>([
  [1, ref(5000)],
  [4, ref(10000)],
  [23, ref(2500)],
  [59, null],
])

test('framework agreement items have no quantity: unit prices only, no totals', () => {
  assert.ok(items.every((i) => itemQuantity(i) === null))
  const totals = quoteTotals(lines, items, references)
  assert.equal(totals.quoted, 4)
  assert.equal(totals.items, 6)
  assert.equal(totals.itemsWithQuantity, 0)
  assert.equal(totals.quotedWithoutQuantity, 4)
  assert.deepEqual(totals.byCurrency, [])
  assert.equal(totals.vsMedian, null)
  // Simple average of the % vs median of the 3 comparable items: (−4 + 2 − 10,6) / 3.
  assert.equal(totals.avgVsMedian?.itemsCompared, 3)
  assert.equal(formatPct(totals.avgVsMedian?.pct ?? 0), '−4,2 %')
})

test('mixed call: totals only with the items that have a quantity', () => {
  const mixed = items.map((i) => (i.itemNumber === 1 ? { ...i, quantity: '10,00 UNIDAD', unit: 'UNIDAD' } : i))
  const totals = quoteTotals(lines, mixed, references)
  assert.equal(totals.itemsWithQuantity, 1)
  assert.equal(totals.quotedWithoutQuantity, 3)
  assert.deepEqual(totals.byCurrency, [{ currency: 'UYU', subtotal: 48000, iva: 10560, total: 58560 }])
  assert.equal(totals.vsMedian?.itemsCompared, 1)
  const doc = quoteDocument(lines, mixed)
  assert.equal(doc?.hasQuantities, true)
  assert.equal(doc?.rowsWithoutQuantity, 3)
  assert.deepEqual(doc?.totals, [{ currency: 'UYU', subtotal: 48000, iva: 10560, total: 58560 }])
})

test('the quote line currency defaults to the item currency ("Moneda: …")', () => {
  assert.equal(defaultQuoteCurrency(items[0]), 'UYU')
  assert.equal(defaultQuoteCurrency({ currency: 'USD' }), 'USD')
  assert.equal(defaultQuoteCurrency({ currency: null }), 'UYU')
  assert.equal(defaultQuoteCurrency({ currency: 'EUR' }), 'UYU')
})

test('Word without quantities: Ítem · Descripción · Precio unitario sin IVA · Moneda · IVA, no totals', async () => {
  const quote = quoteDocument(lines, items)
  assert.ok(quote)
  assert.equal(quote.hasQuantities, false)
  assert.ok(quote.rows.every((r) => r.quantity === null && r.subtotal === null))
  const doc = buildProposalDocument({
    fullText: 'PROPUESTA ECONÓMICA:\nPrecios unitarios sin IVA.\nCONCLUSIÓN:\nGracias.',
    opportunity: { title: 'Convenio Marco 7/2026', organismo: 'UACM - ARCE' },
    branding: { legalName: 'Visuar', logoUrl: null, brandColorPrimary: null, brandColorSecondary: null },
    quote,
  })
  const zip = await JSZip.loadAsync(await Packer.toBuffer(doc))
  const xml = (await zip.file('word/document.xml')?.async('string')) ?? ''
  const text = [...xml.matchAll(/<w:t[^>]*>([^<]*)<\/w:t>/g)].map((m) => m[1])
  const header = text.slice(text.indexOf('Ítem'), text.indexOf('Ítem') + 5)
  assert.deepEqual(header, ['Ítem', 'Descripción', 'Precio unitario sin IVA', 'Moneda', 'IVA'])
  const joined = text.join('|')
  for (const absent of ['Cantidad', 'Subtotal', 'Total con IVA']) assert.ok(!joined.includes(absent), absent)
  assert.ok(joined.includes('|4.800,00|UYU|22 %|'))
  assert.ok(joined.includes('|1.500,00|UYU|10 %|'))
})

test('the AI is told there are no totals in a framework agreement', () => {
  assert.match(quotePromptSummary(lines, items) ?? '', /Convenio marco \/ sin cantidades: se cotizan precios unitarios; no hay totales/)
  assert.doesNotMatch(quotePromptSummary(lines, items) ?? '', /total con IVA/)
})

test('"Convenio Marco" is detected from the title or the type', () => {
  assert.equal(isFrameworkAgreement({ title: 'Convenio Marco 7/2026 UACM - ARCE "Adquisición de Electrodomésticos"' }), true)
  assert.equal(isFrameworkAgreement({ title: 'Adquisición de electrodomésticos', tenderType: 'Convenio Marco' }), true)
  assert.equal(isFrameworkAgreement({ title: 'CD 7044/2026', tenderType: 'Compra Directa' }), false)
})
