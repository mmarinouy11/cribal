// Run with: npm test (ts-node + Node's built-in test runner).

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { extractDocumentLinks } from '@/lib/tender-conditions/documents'
import { parseOpeningRecord } from '../acta'
import {
  actaCandidates,
  decode,
  electronicOpening,
  entryDate,
  isActaEntry,
  judgeCandidate,
  MAX_BLIND_CANDIDATES,
  parseAclaraciones,
  type ActaCandidate,
} from '../acta-source'
import { ACTA_128, ACTA_69, ACTA_7044 } from './fixtures/actas'

// Real ARCE pages and PDFs, downloaded on 14/12/2026 (fixtures/detalle-<id>.html,
// fixtures/acta-<id>.pdf). ARCE writes dates as 09&sol;12&sol;2026 and lists
// "Aclaraciones:" as a table, after a hidden "Historial de cambios" modal that
// repeats the same rows.
const fixture = (name: string) => readFileSync(join(__dirname, 'fixtures', name))
const html = fixture('detalle-1389707.html').toString('utf8')
const ELECTRONIC_NOTE = 'Este procedimiento sólo admite ofertas en línea. La apertura de ofertas se realizará en forma electrónica.'
const ACTA_URL = 'https://www.comprasestatales.gub.uy/Aclaraciones/aclar_llamado_1389707_1.pdf'

test('1389707: the record is the "Acta de Apertura" entry of Aclaraciones, not an attached file', () => {
  const entries = parseAclaraciones(html)
  assert.deepEqual(entries, [
    { date: '09/12/2026 12:01', text: 'Acta de Apertura', url: ACTA_URL },
    {
      date: '26/11/2026 10:29',
      text: 'Se puede cotizar para una, varias o todas las dependencias. En la oferta debe quedar claro para cuál o cuáles dependencias se está cotizando.',
      url: null,
    },
  ])
  assert.equal(entryDate(entries[0].date)?.toISOString(), '2026-12-09T12:01:00.000Z')
  // "Archivo adjunto" holds only the pedido.
  assert.deepEqual(
    extractDocumentLinks(html).map((d) => d.name),
    ['pedido_1389707.docx', 'aclar_llamado_1389707_1.pdf']
  )
  // "Apertura electrónica" is a popover button, not a link.
  assert.deepEqual(electronicOpening(html), { url: null, note: ELECTRONIC_NOTE })
})

test('1389707: the section stops at its table (no contact info, items or analytics script in the entries)', () => {
  const texts = parseAclaraciones(html).map((e) => e.text).join(' ')
  for (const leak of ['Información de contacto', 'Ítems del llamado', 'pageview', 'Fecha y texto', 'Archivo adjunto de la aclaración', '&sol;']) {
    assert.ok(!texts.includes(leak), leak)
  }
})

test('1389575: five entries, each with its file (.pdf / .docx), the record first', () => {
  const page = fixture('detalle-1389575.html').toString('utf8')
  const entries = parseAclaraciones(page)
  const url = (n: string) => `https://www.comprasestatales.gub.uy/Aclaraciones/aclar_llamado_1389575_${n}`
  assert.deepEqual(entries, [
    { date: '02/12/2026 12:01', text: 'Acta de Apertura', url: url('4.pdf') },
    { date: '01/12/2026 15:44', text: 'Consulta y respuesta 3', url: url('3.docx') },
    { date: '01/12/2026 15:42', text: 'Consulta y respuesta', url: url('2.docx') },
    { date: '27/11/2026 15:59', text: 'Consultas y aclaraciones 2', url: url('1.docx') },
    { date: '26/11/2026 12:08', text: 'Consultas y aclaraciones', url: url('0.docx') },
  ])
  const candidates = actaCandidates({ links: extractDocumentLinks(page), aclaraciones: entries, condDocs: [] })
  assert.deepEqual(candidates[0] && [candidates[0].name, candidates[0].via], ['aclar_llamado_1389575_4.pdf', 'ACLARACION'])
  assert.ok(!candidates.some((c) => c.name.startsWith('pliego_')))
  assert.deepEqual(electronicOpening(page), { url: null, note: ELECTRONIC_NOTE })
})

test('1389813: an entry without a file, and a date inside an entry\'s text stays in the text', () => {
  const page = fixture('detalle-1389813.html').toString('utf8')
  const url = (n: string) => `https://www.comprasestatales.gub.uy/Aclaraciones/aclar_llamado_1389813_${n}.pdf`
  assert.deepEqual(parseAclaraciones(page), [
    { date: '07/12/2026 11:01', text: 'Acta de Apertura', url: url('4') },
    {
      date: '30/11/2026 09:15',
      text: 'SE REALIZARA VISITA DE CARACTER OBLIGATORIO EL DIA MARTES 01/12/2026 A LA HORA 10:00 EN Bvar. JOSE BATLLE Y ORDOÑEZ 4016',
      url: null,
    },
    { date: '27/11/2026 09:15', text: 'ACLARACIONES', url: url('2') },
    { date: '27/11/2026 09:14', text: 'PLIEGO MODIFICADO', url: url('1') },
    { date: '26/11/2026 14:11', text: 'ANEXO I', url: url('0') },
  ])
})

test('entities: &sol;, &amp;, accents (any case), numeric, &nbsp;', () => {
  assert.equal(decode('09&sol;12&sol;2026 &amp; INFORMACI&Oacute;N &aacute; N&ordm;&nbsp;1 &#39;x&#39; &#x2F;'), "09/12/2026 & INFORMACIÓN á Nº 1 'x' /")
  const entity = '<div class="h4">Aclaraciones:</div><table><tr><td><strong>01&sol;12&sol;2026 10:00hs</strong><br/>Pliego &amp; anexo &Uacute;NICO</td>' +
    '<td><a href="/Aclaraciones/a.pdf?x=1&amp;y=2">x</a></td></tr></table>'
  assert.deepEqual(parseAclaraciones(entity), [
    { date: '01/12/2026 10:00', text: 'Pliego & anexo ÚNICO x', url: 'https://www.comprasestatales.gub.uy/Aclaraciones/a.pdf?x=1&y=2' },
  ])
})

test('"Apertura electrónica" as a link is still followed; no button, null', () => {
  assert.deepEqual(electronicOpening('<a class="btn" href="/x/apertura&sol;1">Apertura electr&oacute;nica</a>'), {
    url: 'https://www.comprasestatales.gub.uy/x/apertura/1',
    note: null,
  })
  assert.equal(electronicOpening('<button>Ingresar</button>'), null)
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

test('regression 1389707: the real record\'s text (cells joined without spaces) yields the 4 offerers and the date', () => {
  const record = parseOpeningRecord(ACTA_7044)
  assert.equal(record.openedAt?.toISOString(), '2026-12-09T12:00:00.000Z')
  assert.deepEqual(record.offerers, [
    { rut: '216526000014', name: 'BICLIMA SRL' },
    { rut: '130188730018', name: 'ELDUAYEN VALLEJO PABLO FEDERICO' },
    { rut: '215506910017', name: 'ELECTROAIRE SRL' },
    { rut: '215943360014', name: 'GASTELUMENDI MARQUEZ ALEJANDRO JOSE' },
  ])
  const verdict = judgeCandidate(viaEntry, ACTA_7044, viaEntry.name)
  assert.equal(verdict.taken, true)
  assert.equal(verdict.contentKind, 'ACTA_APERTURA')
  assert.match(verdict.reason, /Acta de Apertura.*4 oferentes/)
})

test('the real SICE PDFs through pdf-parse give exactly the fixture texts', async () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const pdfParse = require('pdf-parse/lib/pdf-parse.js') as (data: Uint8Array) => Promise<{ text: string }>
  for (const [id, text, count] of [['1389707', ACTA_7044, 4], ['1391105', ACTA_128, 12], ['1389491', ACTA_69, 19]] as const) {
    const parsed = (await pdfParse(new Uint8Array(fixture(`acta-${id}.pdf`)))).text.trim()
    assert.equal(parsed, text, id)
    assert.equal(parseOpeningRecord(parsed).offerers.length, count, id)
  }
})

test('verdicts: a record without readable offerers, a blind file that is not a record, no text', () => {
  assert.deepEqual(
    [judgeCandidate(viaEntry, 'Presentaron ofertas:ACTA DE APERTURA\nTipoNro. DocumentoNombre Proveedor', viaEntry.name).taken],
    [false]
  )
  assert.match(judgeCandidate(viaEntry, 'Presentaron ofertas:ACTA DE APERTURA', viaEntry.name).reason, /no tiene oferentes/)
  const blind = { ...viaEntry, via: 'CONTENIDO' as const, entry: null }
  assert.match(judgeCandidate(blind, 'Se aclara que el plazo de entrega es de 30 días.', blind.name).reason, /no es un acta/)
  assert.equal(judgeCandidate(blind, ACTA_7044, blind.name).taken, true)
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
