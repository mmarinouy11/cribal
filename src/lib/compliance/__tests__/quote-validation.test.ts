import assert from 'node:assert/strict'
import test from 'node:test'
import JSZip from 'jszip'
import { Packer } from 'docx'
import type { TenderItem } from '@/lib/scraper/arce-parser'
import type { Quoting } from '@/lib/tender-conditions/schema'
import { quoteDocument } from '@/lib/quote/export'
import { buildProposalDocument } from '@/lib/export/proposal-docx'
import { hasBlockingIssues, lineWithVat, quotingRulesText, validateQuoteAgainstConditions, withVat } from '../quote-validation'

const cite = (quote: string, valueVerified?: boolean) => ({ document: 'pliego.pdf', page: 1, quote, ...(valueVerified === undefined ? {} : { valueVerified }) })

/** CD 126/2026 (1390749): "MONEDA NACIONAL … PRECIO UNITARIO … con IMPUESTOS INCLUIDOS, y precio TOTAL CON IMPUESTOS". */
const CD126: Quoting = {
  currency: { value: 'UYU', citation: cite('Las cotizaciones se harán en MONEDA NACIONAL') },
  vatBasis: { value: 'CON_IVA', citation: cite('PRECIO UNITARIO del artículo ofertado, con IMPUESTOS INCLUIDOS') },
  partialItemsAllowed: { value: false, citation: cite('Se deberán cotizar todos los ítems') },
  maxPrice: null,
  priceAdjustment: null,
}

/** CM 7/2026 (1373339): prices without VAT, partial quoting allowed. */
const CM7: Quoting = {
  currency: { value: 'UYU', citation: cite('en moneda nacional') },
  vatBasis: { value: 'SIN_IVA', citation: cite('precios sin IVA') },
  partialItemsAllowed: { value: true, citation: cite('se podrá cotizar uno o más ítems') },
  maxPrice: null,
  priceAdjustment: null,
}

const items: TenderItem[] = [
  { itemNumber: 1, name: 'AIRE ACONDICIONADO 12000 BTU', articleCode: '1', quantity: '2,00 UNIDAD', unit: 'UNIDAD' },
  { itemNumber: 2, name: 'AIRE ACONDICIONADO 18000 BTU', articleCode: '2', quantity: '1,00 UNIDAD', unit: 'UNIDAD' },
  { itemNumber: 3, name: 'INSTALACIÓN', articleCode: '3', quantity: '3,00 UNIDAD', unit: 'UNIDAD' },
]
const line = (itemNumber: number, unitPrice: number | null, currency = 'UYU', ivaRate = 22) => ({ itemNumber, unitPrice, currency, ivaRate })

test('CD 126: VAT included, a line in USD and an unquoted item when every item must be quoted', () => {
  const v = validateQuoteAgainstConditions(CD126, [line(1, 20000), line(2, 900, 'USD')], items)
  assert.equal(v.vatIncluded, true)
  assert.equal(v.currency, 'UYU')
  assert.equal(v.lineErrors[2], 'El pliego pide cotizar en pesos uruguayos.')
  assert.equal(v.lineErrors[1], undefined)
  const messages = v.issues.map((i) => `${i.level}: ${i.message}`)
  assert.deepEqual(messages, [
    'error: 1 ítem(s) cotizado(s) en otra moneda: el pliego pide pesos uruguayos (ítem 2).',
    'info: El pliego pide precios con IVA incluido: Mi cotización calcula el precio con IVA y el Word lo muestra así.',
    'error: El pliego exige cotizar todos los ítems: faltan 1 (ítem 3).',
  ])
  assert.equal(hasBlockingIssues(v), true)
})

test('CM 7: without VAT and partial quoting allowed → nothing to fix', () => {
  const v = validateQuoteAgainstConditions(CM7, [line(1, 20000)], items)
  assert.equal(v.vatIncluded, false)
  assert.deepEqual(v.issues, [])
  assert.equal(hasBlockingIssues(v), false)
  // No conditions at all: nothing checked.
  assert.deepEqual(validateQuoteAgainstConditions(null, [line(1, 1, 'USD')], items).issues, [])
})

test('max price: warning when the total goes over a trusted ceiling; an untrusted one is ignored', () => {
  const withMax = (verified: boolean): Quoting => ({
    ...CM7,
    maxPrice: { value: '$ 50.000 sin IVA', citation: cite('precio máximo de $ 50.000', verified) },
  })
  const v = validateQuoteAgainstConditions(withMax(true), [line(1, 20000), line(2, 15000)], items)
  assert.deepEqual(v.issues, [
    { level: 'warning', message: 'El total sin IVA (UYU 55.000,00) supera el precio máximo del pliego ($ 50.000 sin IVA).' },
  ])
  assert.equal(hasBlockingIssues(v), false)
  assert.deepEqual(validateQuoteAgainstConditions(withMax(false), [line(1, 20000), line(2, 15000)], items).issues, [])
})

test('prices with VAT: unit and line total', () => {
  assert.equal(withVat(20000, 22), 24400)
  assert.deepEqual(lineWithVat({ unitPrice: 20000, ivaRate: 22 }, items[0]), { unitWithVat: 24400, totalWithVat: 48800 })
  assert.deepEqual(lineWithVat({ unitPrice: null, ivaRate: 22 }, items[0]), { unitWithVat: null, totalWithVat: null })
})

test('Word for CD 126: "Precio unitario con IVA" and "Total con IVA" per line, totals with VAT', async () => {
  const quoteLines = [1, 2, 3].map((n) => ({ ...line(n, n * 10000), brand: null, model: null }))
  const quote = quoteDocument(quoteLines, items, { vatIncluded: true })
  assert.ok(quote)
  assert.deepEqual(
    quote.rows.map((r) => [r.unitPriceWithVat, r.totalWithVat]),
    [
      [12200, 24400],
      [24400, 24400],
      [36600, 109800],
    ]
  )
  const doc = buildProposalDocument({
    fullText: 'PROPUESTA ECONÓMICA:\nPrecios con impuestos incluidos.',
    opportunity: { title: 'CD 126/2026', organismo: 'Policía Caminera' },
    branding: { legalName: 'Frío Sur', logoUrl: null, brandColorPrimary: null, brandColorSecondary: null },
    quote,
  })
  const zip = await JSZip.loadAsync(await Packer.toBuffer(doc))
  const xml = (await zip.file('word/document.xml')?.async('string')) ?? ''
  const text = [...xml.matchAll(/<w:t[^>]*>([^<]*)<\/w:t>/g)].map((m) => m[1])
  const header = text.slice(text.indexOf('Ítem'), text.indexOf('Ítem') + 6)
  assert.deepEqual(header, ['Ítem', 'Descripción', 'Cantidad', 'Precio unitario con IVA', 'Moneda', 'Total con IVA'])
  const joined = text.join('|')
  assert.ok(joined.includes('|12.200,00|UYU|24.400,00|'), joined)
  assert.ok(!joined.includes('Precio unitario sin IVA'))
  assert.ok(!joined.includes('Subtotal sin IVA'))
  assert.ok(joined.includes('IVA incluido:'))
  assert.ok(joined.includes('Total con IVA (UYU):'))
  // SIN_IVA stays as before.
  assert.equal(quoteDocument(quoteLines, items)?.vatIncluded, false)
})

test('quotingRulesText: the pliego\'s forma de cotizar in one line (trusted values only)', () => {
  const c = (quote: string, valueVerified?: boolean) => ({ document: 'p.pdf', page: 1, quote, ...(valueVerified === undefined ? {} : { valueVerified }) })
  assert.equal(
    quotingRulesText({
      currency: { value: 'UYU', citation: c('en pesos uruguayos') },
      vatBasis: { value: 'SIN_IVA', citation: c('sin impuestos') },
      partialItemsAllowed: { value: false, citation: c('cotizar todos los ítems') },
      maxPrice: { value: '1.000.000', citation: c('hasta 2.000.000', false) },
      priceAdjustment: null,
    }),
    'Pesos uruguayos · Precios sin IVA · Todos los ítems'
  )
  assert.equal(quotingRulesText(null), null)
})
