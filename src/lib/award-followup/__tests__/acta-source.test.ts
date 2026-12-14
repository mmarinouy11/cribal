// Run with: npm test (ts-node + Node's built-in test runner).

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { extractDocumentLinks } from '@/lib/tender-conditions/documents'
import { parseOpeningRecord } from '../acta'
import {
  actaCandidates,
  electronicOpeningUrl,
  entryDate,
  isActaEntry,
  judgeCandidate,
  MAX_BLIND_CANDIDATES,
  parseAclaraciones,
  type ActaCandidate,
} from '../acta-source'
import { ACTA_7044_PDF_TEXT } from './fixtures/actas'
import { acta7044Pdf } from './fixtures/table-pdf'

const html = readFileSync(join(__dirname, 'fixtures', 'detalle-1389707.html'), 'utf8')
const ACTA_URL = 'https://www.comprasestatales.gub.uy/Aclaraciones/aclar_llamado_1389707_1.pdf'

test('1389707: the record is the "Acta de Apertura" entry of Aclaraciones, not an attached file', () => {
  const entries = parseAclaraciones(html)
  assert.deepEqual(entries, [
    { date: '09/12/2026 12:01', text: 'Acta de Apertura', url: ACTA_URL },
    {
      date: '26/11/2026 10:29',
      text: 'Se puede cotizar para una, varias o todas las dependencias detalladas en el pedido.',
      url: null,
    },
  ])
  assert.equal(entryDate(entries[0].date)?.toISOString(), '2026-12-09T12:01:00.000Z')
  // "Archivo adjunto" holds only the pedido.
  assert.deepEqual(
    extractDocumentLinks(html).map((d) => d.name),
    ['pedido_1389707.docx', 'aclar_llamado_1389707_1.pdf']
  )
  assert.equal(electronicOpeningUrl(html), 'https://www.comprasestatales.gub.uy/consultas/detalle/mostrar-apertura/1/id/1389707')
})

test('1389707: the entry is the first candidate; the pedido never is one', () => {
  const candidates = actaCandidates({ links: extractDocumentLinks(html), aclaraciones: parseAclaraciones(html), condDocs: [] })
  assert.deepEqual(
    candidates.map((c) => [c.name, c.via]),
    [['aclar_llamado_1389707_1.pdf', 'ACLARACION']]
  )
  assert.equal(candidates[0].entry?.date, '09/12/2026 12:01')
})

test('"Acta de Apertura" in any case and with or without accents', () => {
  for (const text of ['Acta de Apertura', 'ACTA DE APERTURA', 'acta de apertura de ofertas', 'Ácta  de  Apertura']) {
    assert.equal(isActaEntry({ text }), true, text)
  }
  assert.equal(isActaEntry({ text: 'Se puede cotizar para una, varias o todas las dependencias' }), false)
})

test('candidates: COND\'s ACTA_APERTURA when the page gives no entry; blind ones capped, never the pliego', () => {
  const doc = (name: string, dir = 'Aclaraciones') => ({ name, url: `https://www.comprasestatales.gub.uy/${dir}/${name}` })
  const links = [
    doc('pliego_1.pdf', 'Pliegos'),
    doc('pedido_1.docx', 'Pliegos'),
    ...Array.from({ length: 5 }, (_, i) => doc(`aclar_llamado_1_${i + 1}.pdf`)),
  ]
  const candidates = actaCandidates({
    links,
    aclaraciones: [],
    condDocs: [{ ...doc('aclar_llamado_1_2.pdf'), kind: 'ACTA_APERTURA' }],
  })
  assert.deepEqual(
    candidates.map((c) => [c.name, c.via, c.condKind]),
    [
      ['aclar_llamado_1_2.pdf', 'COND', 'ACTA_APERTURA'],
      ['aclar_llamado_1_5.pdf', 'CONTENIDO', null],
      ['aclar_llamado_1_4.pdf', 'CONTENIDO', null],
      ['aclar_llamado_1_3.pdf', 'CONTENIDO', null],
    ]
  )
  assert.equal(candidates.filter((c) => c.via === 'CONTENIDO').length, MAX_BLIND_CANDIDATES)
})

const viaEntry: ActaCandidate = {
  name: 'aclar_llamado_1389707_1.pdf',
  url: ACTA_URL,
  via: 'ACLARACION',
  entry: { date: '09/12/2026 12:01', text: 'Acta de Apertura', url: ACTA_URL },
  condKind: null,
}

test('regression 1389707: the text pdf-parse gives (cells joined without spaces) yields the 4 offerers and the date', () => {
  const record = parseOpeningRecord(ACTA_7044_PDF_TEXT)
  assert.equal(record.openedAt?.toISOString(), '2026-12-09T12:00:00.000Z')
  assert.deepEqual(record.offerers, [
    { rut: '216526000014', name: 'BICLIMA SRL' },
    { rut: '130188730018', name: 'ELDUAYEN VALLEJO PABLO FEDERICO' },
    { rut: '215506910017', name: 'ELECTROAIRE SRL' },
    { rut: '215943360014', name: 'GASTELUMENDI MARQUEZ ALEJANDRO JOSE' },
  ])
  const verdict = judgeCandidate(viaEntry, ACTA_7044_PDF_TEXT, viaEntry.name)
  assert.equal(verdict.taken, true)
  assert.equal(verdict.contentKind, 'ACTA_APERTURA')
  assert.match(verdict.reason, /Acta de Apertura.*4 oferentes/)
})

test('regression 1389707: a SICE-like PDF through pdf-parse gives exactly that text', async () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const pdfParse = require('pdf-parse/lib/pdf-parse.js') as (data: Uint8Array) => Promise<{ text: string }>
  const { text } = await pdfParse(new Uint8Array(acta7044Pdf()))
  assert.equal(text.trim(), ACTA_7044_PDF_TEXT)
})

test('verdicts: a record without readable offerers, a blind file that is not a record, no text', () => {
  assert.deepEqual(
    [judgeCandidate(viaEntry, 'Presentaron ofertas:ACTA DE APERTURA\nTipoNro. DocumentoNombre Proveedor', viaEntry.name).taken],
    [false]
  )
  assert.match(judgeCandidate(viaEntry, 'Presentaron ofertas:ACTA DE APERTURA', viaEntry.name).reason, /no tiene oferentes/)
  const blind = { ...viaEntry, via: 'CONTENIDO' as const, entry: null }
  assert.match(judgeCandidate(blind, 'Se aclara que el plazo de entrega es de 30 días.', blind.name).reason, /no es un acta/)
  assert.equal(judgeCandidate(blind, ACTA_7044_PDF_TEXT, blind.name).taken, true)
  assert.equal(judgeCandidate(viaEntry, null, viaEntry.name).reason, 'sin texto legible')
})

test('the parser does not need spaces: joined rows, joined date, cédulas', () => {
  const r = parseOpeningRecord('09/12/202612:00 PM\nRUT216526000014BICLIMA SRLRUT130188730018ELDUAYEN VALLEJO PABLO FEDERICO\nC.I.1.234.567-8PEREZ JUAN')
  assert.equal(r.openedAt?.toISOString(), '2026-12-09T12:00:00.000Z')
  assert.deepEqual(r.offerers, [
    { rut: '216526000014', name: 'BICLIMA SRL' },
    { rut: '130188730018', name: 'ELDUAYEN VALLEJO PABLO FEDERICO' },
    { rut: '12345678', name: 'PEREZ JUAN' },
  ])
})

test('Aclaraciones in other markups: a table, and links without the heading', () => {
  const table = `<h4>Aclaraciones</h4><table><tr><td>09/12/2026 - 12:01 hs</td><td>ACTA DE APERTURA</td>
    <td><a href="https://www.comprasestatales.gub.uy/Aclaraciones/aclar_llamado_1389707_1.pdf">Descargar</a> (.pdf 45 Kb)</td></tr>
    <tr><td>26/11/2026 - 10:29 hs</td><td>Se puede cotizar para una, varias o todas las dependencias.</td><td></td></tr></table>
    <h4>Archivo adjunto</h4><a href="/Pliegos/pedido_1389707.docx">pedido_1389707.docx</a>`
  assert.deepEqual(parseAclaraciones(table), [
    { date: '09/12/2026 12:01', text: 'ACTA DE APERTURA', url: ACTA_URL },
    { date: '26/11/2026 10:29', text: 'Se puede cotizar para una, varias o todas las dependencias.', url: null },
  ])
  const loose = '<div><span>09/12/2026 12:01hs</span> Acta de Apertura <a href="/Aclaraciones/aclar_llamado_1389707_1.pdf">.pdf 45 Kb</a></div>'
  const [entry] = parseAclaraciones(loose)
  assert.equal(entry.url, ACTA_URL)
  assert.equal(entry.date, '09/12/2026 12:01')
  assert.equal(isActaEntry(entry), true)
})
