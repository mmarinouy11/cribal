// Run with: npm test (ts-node + Node's built-in test runner).

import assert from 'node:assert/strict'
import test from 'node:test'
import JSZip from 'jszip'
import { Packer } from 'docx'
import type { TenderItem } from '@/lib/scraper/arce-parser'
import type { QuoteLineView } from '../load'
import { quoteDocument, unpricedItemCount } from '../export'
import { buildProposalDocument } from '@/lib/export/proposal-docx'

const items: TenderItem[] = [
  {
    itemNumber: 1,
    name: 'EQUIPO DE AIRE ACONDICIONADO SPLIT',
    articleCode: '4472',
    quantity: '7,00 UNIDAD',
    unit: 'UNIDAD',
    characteristics: { Potencia: '18000 BTU / H' },
  },
  { itemNumber: 2, name: 'SOPORTE', articleCode: '9', quantity: '7,00 UNIDAD', unit: 'UNIDAD' },
  { itemNumber: 3, name: 'INSTALACIÓN', articleCode: '10', quantity: '1,00 UNIDAD', unit: 'UNIDAD' },
]

// As loaded from the database, internal note included.
const lines: QuoteLineView[] = [
  {
    itemNumber: 1,
    articleCode: '4472',
    unitPrice: 19000,
    currency: 'UYU',
    ivaRate: 22,
    brand: 'MIDEA',
    model: 'MSAF-18',
    note: 'NOTA INTERNA: margen 12 %, la mediana es 19.605,90',
    updatedAt: '2026-12-10T00:00:00.000Z',
  },
  {
    itemNumber: 2,
    articleCode: '9',
    unitPrice: null,
    currency: 'UYU',
    ivaRate: 22,
    brand: 'GENÉRICO',
    model: null,
    note: 'sin precio todavía',
    updatedAt: '2026-12-10T00:00:00.000Z',
  },
  {
    itemNumber: 3,
    articleCode: '10',
    unitPrice: 250,
    currency: 'USD',
    ivaRate: 0,
    brand: null,
    model: null,
    note: null,
    updatedAt: '2026-12-10T00:00:00.000Z',
  },
]

async function documentXml(): Promise<string> {
  const doc = buildProposalDocument({
    fullText: 'PROPUESTA\nOfrecemos equipos split.',
    opportunity: { title: 'CD 7044/2026', organismo: 'MTOP' },
    branding: { legalName: 'Clima SA', logoUrl: null, brandColorPrimary: null, brandColorSecondary: null },
    quote: quoteDocument(lines, items),
    now: new Date('2026-12-10T12:00:00Z'),
  })
  const zip = await JSZip.loadAsync(await Packer.toBuffer(doc))
  const xml = await zip.file('word/document.xml')?.async('string')
  assert.ok(xml)
  // Plain text of the runs.
  return [...xml.matchAll(/<w:t[^>]*>([^<]*)<\/w:t>/g)].map((m) => m[1]).join('|')
}

test('the quote table: priced items only, brand/model, quantity from the item, totals per currency', () => {
  const quote = quoteDocument(lines, items)
  assert.ok(quote)
  assert.deepEqual(
    quote.rows.map((r) => [r.itemNumber, r.description, r.brandModel, r.quantity, r.unitPrice, r.currency, r.subtotal]),
    [
      [1, 'Equipo de aire acondicionado split — Potencia 18.000 BTU/h', 'MIDEA · MSAF-18', '7 UNIDAD', 19000, 'UYU', 133000],
      [3, 'Instalación', null, '1 UNIDAD', 250, 'USD', 250],
    ]
  )
  assert.equal(quote.showBrandModel, true)
  assert.deepEqual(quote.totals, [
    { currency: 'UYU', subtotal: 133000, iva: 29260, total: 162260 },
    { currency: 'USD', subtotal: 250, iva: 0, total: 250 },
  ])
  assert.equal(unpricedItemCount(lines, items), 1)
  assert.equal(quoteDocument([lines[1]], items), null)
})

test('the Word document has the quote and never market data nor the internal note', async () => {
  const text = await documentXml()
  for (const expected of ['Cotización', 'Precio unitario sin IVA', 'MIDEA · MSAF-18', '19.000,00', '133.000,00', 'Total con IVA (UYU): $ 162.260,00', 'Total con IVA (USD): U$S 250,00']) {
    assert.ok(text.includes(expected), expected)
  }
  for (const forbidden of ['NOTA INTERNA', 'sin precio todavía', 'GENÉRICO', 'margen', 'ediana', 'Rango habitual', 'Referencia', 'típico', 'vs mediana', 'Diferencia', 'Soporte']) {
    assert.ok(!text.includes(forbidden), forbidden)
  }
})
