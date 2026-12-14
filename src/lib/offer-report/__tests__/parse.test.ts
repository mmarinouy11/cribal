// Run with: npm test (ts-node + Node's built-in test runner).
//
// fixtures/reporte-ofertas-sice-real.xlsx: a real "Reporte de comparación de
// ofertas" exported from SICE (3 items, merged offerer columns D:E and K:L).

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import AdmZip from 'adm-zip'
import {
  NOT_SICE_REPORT_MESSAGE,
  OfferReportFormatError,
  parseItemTitle,
  parseOfferReport,
  rankOffers,
  reportDate,
  reportItemWarnings,
  reportNumber,
} from '../parse'
import { readXlsx } from '../xlsx'

const file = readFileSync(join(__dirname, 'fixtures', 'reporte-ofertas-sice-real.xlsx'))
const report = parseOfferReport(file)
const item = (n: number) => {
  const found = report.items.find((i) => i.itemNumber === n)
  assert.ok(found, `item ${n}`)
  return found
}

test('real report: three items, their titles and article codes, 25 offers', () => {
  // Item 1 has 8 offerer columns in the file (D, F, G, H, I, J, K, M); item 2 has 9 (… M, N).
  assert.deepEqual(
    report.items.map((i) => [i.itemNumber, i.articleCode, i.title, i.offers.length, i.requestedQuantity]),
    [
      [1, '2182', 'SOFTWARE DE SISTEMA OPERATIVO', 8, '1.00 (UNIDAD)'],
      [2, '74875', 'LICENCIA DE SOFTWARE', 9, '350.00 (UNIDAD)'],
      [3, '74875', 'LICENCIA DE SOFTWARE', 8, '5.00 (UNIDAD)'],
    ]
  )
  assert.equal(report.offersCount, 25)
  assert.deepEqual(report.warnings, [])
})

test('item 1 (cód. 2182): LOGISTICA 21 SAS first at $ 6.450, SSI LTDA last at $ 57.476, URUDATA quotes 4.00', () => {
  const offers = item(1).offers
  assert.deepEqual(
    offers.map((o) => o.supplierName),
    [
      'LOGISTICA 21 SAS',
      'A T S.A.S',
      'URUDATA SOCIEDAD ANONIMA',
      'ARNALDO C CASTRO S A',
      'TELEMOVIL URUGUAY S.A',
      'PALDIR S A',
      'I D S LIMITADA',
      'SSI LTDA',
    ]
  )
  // Merged D:E and K:L: one offerer each, read from the anchor column.
  assert.deepEqual(offers.map((o) => o.column), ['D', 'F', 'G', 'H', 'I', 'J', 'K', 'M'])
  assert.deepEqual(offers[0], {
    supplierName: 'LOGISTICA 21 SAS',
    variation: null,
    unitPriceNoTax: 6450,
    currency: 'PESOS URUGUAYOS',
    quantity: '1.00 (UNIDAD)',
    tax: 'IVA BASICO',
    totalWithTax: 7869,
    observation: null,
    preference: null,
    submittedAt: offers[0].submittedAt,
    rankInItem: 1,
    column: 'D',
  })
  assert.equal(offers[offers.length - 1].unitPriceNoTax, 57476)
  assert.equal(offers[offers.length - 1].rankInItem, offers.length)
  const urudata = offers.find((o) => o.supplierName.startsWith('URUDATA'))
  assert.equal(urudata?.quantity, '4.00 (UNIDAD)')
  assert.equal(urudata?.totalWithTax, 163264.26) // 33.455,79 × 4 × 1,22
  assert.ok(offers.filter((o) => o !== urudata).every((o) => o.quantity === '1.00 (UNIDAD)'))
  // Observation with line breaks, collapsed; characteristics rows ignored.
  assert.equal(offers.find((o) => o.supplierName.startsWith('TELEMOVIL'))?.observation, 'Windows Server 2025 Standard - 16 Core License Pack')
  assert.ok(offers.every((o) => o.variation !== 'SISTEMA OPERATIVO'))
})

test('item 2 (cód. 74875, 350 units): A T S.A.S first at $ 1.399, TENARAI 7th at $ 2.378, LOGISTICA last at $ 4.500', () => {
  const offers = item(2).offers
  assert.equal(offers.length, 9)
  assert.deepEqual([offers[0].supplierName, offers[0].unitPriceNoTax, offers[0].rankInItem], ['A T S.A.S', 1399, 1])
  const tenarai = offers.find((o) => o.supplierName === 'TENARAI TECHNOLOGIES S.A.')
  assert.deepEqual([tenarai?.unitPriceNoTax, tenarai?.rankInItem, tenarai?.totalWithTax], [2378, 7, 1015406])
  assert.deepEqual([offers[8].supplierName, offers[8].unitPriceNoTax, offers[8].rankInItem], ['LOGISTICA 21 SAS', 4500, 9])
  assert.ok(offers.every((o) => o.quantity === '350.00 (UNIDAD)'))
  // Every price × quantity × 1,22 is the total with tax.
  for (const o of offers) assert.ok(Math.abs((o.unitPriceNoTax as number) * 350 * 1.22 - (o.totalWithTax as number)) < 0.05, o.supplierName)
})

test('item 3 (cód. 74875, 5 units): LOGISTICA 21 SAS first at $ 4.500, SSI LTDA last at $ 10.550', () => {
  const offers = item(3).offers
  assert.equal(offers.length, 8)
  assert.deepEqual([offers[0].supplierName, offers[0].unitPriceNoTax], ['LOGISTICA 21 SAS', 4500])
  assert.deepEqual([offers[7].supplierName, offers[7].unitPriceNoTax, offers[7].rankInItem], ['SSI LTDA', 10550, 8])
})

test('"Fecha de Ingreso": Excel serials become Montevideo wall times', () => {
  // 46357.45694444422 → 01/12/2026 10:58 (wall time, UTC fields).
  assert.equal(item(1).offers[0].submittedAt?.toISOString(), '2026-12-01T10:58:00.000Z')
  assert.equal(reportDate('02/12/2026 10:58')?.toISOString(), '2026-12-02T10:58:00.000Z')
  assert.equal(reportDate('sin fecha'), null)
})

test('ranking: ascending by unit price within each currency, ties share a position, no price no position', () => {
  const o = (unitPriceNoTax: number | null, currency = 'PESOS URUGUAYOS') => ({ unitPriceNoTax, currency })
  assert.deepEqual(rankOffers([o(30), o(10), o(10), o(20), o(null)]), [4, 1, 1, 3, null])
  assert.deepEqual(rankOffers([o(30), o(5, 'DOLARES'), o(10), o(7, 'DOLARES')]), [2, 1, 1, 2])
})

test('item titles, numbers and labels in other spellings', () => {
  assert.deepEqual(parseItemTitle('Item Nº 1    SOFTWARE DE SISTEMA OPERATIVO (Cód. Artículo: 2182)'), {
    itemNumber: 1,
    title: 'SOFTWARE DE SISTEMA OPERATIVO',
    articleCode: '2182',
  })
  assert.deepEqual(parseItemTitle('ÍTEM N° 12 PAPEL A4 (COD. ARTICULO 4472)'), { itemNumber: 12, title: 'PAPEL A4', articleCode: '4472' })
  assert.equal(parseItemTitle('Precio Unitario'), null)
  assert.equal(reportNumber('6.450,50'), 6450.5)
  assert.equal(reportNumber('6450.0000'), 6450)
  assert.equal(reportNumber('$ 6.450'), 6450)
})

test('not the SICE report: a clear error (another spreadsheet, a non-xlsx file)', () => {
  const other = new AdmZip()
  other.addFile('xl/workbook.xml', Buffer.from('<workbook><sheets><sheet name="Hoja1" sheetId="1" r:id="rId1"/></sheets></workbook>'))
  other.addFile('xl/_rels/workbook.xml.rels', Buffer.from('<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>'))
  other.addFile(
    'xl/worksheets/sheet1.xml',
    Buffer.from('<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Nombre</t></is></c><c r="B1"><v>12</v></c></row></sheetData></worksheet>')
  )
  for (const buffer of [other.toBuffer(), Buffer.from('%PDF-1.4 no es una planilla')]) {
    assert.throws(() => parseOfferReport(buffer), (e: unknown) => e instanceof OfferReportFormatError && e.message === NOT_SICE_REPORT_MESSAGE)
  }
})

test('the same report with shared strings (as Excel saves it) reads the same', () => {
  // Re-save the real sheet with every inline string moved to xl/sharedStrings.xml.
  const zip = new AdmZip(file)
  const sheetXml = zip.readAsText('xl/worksheets/sheet1.xml')
  const strings: string[] = []
  const shared = sheetXml.replace(/<c ([^>]*?)t="inlineStr"([^>]*)>([\s\S]*?)<\/c>/g, (_m, a: string, b: string, body: string) => {
    const t = [...body.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((m) => m[1]).join('')
    if (!t) return `<c ${a}${b}/>`
    strings.push(t)
    return `<c ${a}t="s"${b}><v>${strings.length - 1}</v></c>`
  })
  zip.updateFile('xl/worksheets/sheet1.xml', Buffer.from(shared))
  zip.addFile('xl/sharedStrings.xml', Buffer.from(`<sst>${strings.map((s) => `<si><t>${s}</t></si>`).join('')}</sst>`))
  assert.deepEqual(parseOfferReport(zip.toBuffer()), report)
  assert.equal(readXlsx(zip.toBuffer())[0].name, 'ReporteComparacionOfertas')
})

test('items the call does not have, or with another article code: warnings, never errors', () => {
  const call = [
    { itemNumber: 1, articleCode: '2182' },
    { itemNumber: 2, articleCode: '74875' },
  ]
  assert.deepEqual(reportItemWarnings(report.items, call), [
    'El ítem 3 del reporte no está en este llamado: revisá que sea el reporte de esta compra.',
  ])
  assert.deepEqual(reportItemWarnings(report.items, [{ itemNumber: 1, articleCode: '9999' }]), [
    'Los ítems 2, 3 del reporte no están en este llamado: revisá que sea el reporte de esta compra.',
    'El ítem 1 del reporte es el artículo 2182 y en el llamado es el 9999.',
  ])
  assert.deepEqual(reportItemWarnings(report.items, []), [])
})
