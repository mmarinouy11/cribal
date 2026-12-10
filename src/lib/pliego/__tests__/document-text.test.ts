// Run with: npm test (ts-node + Node's built-in test runner).

import assert from 'node:assert/strict'
import test from 'node:test'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import AdmZip from 'adm-zip'
import { extractDocumentText, extensionOf, isLegacyWordUrl, MAX_PLIEGO_CHARS } from '../document-text'

// --- Fixtures -----------------------------------------------------------------

const CONTENT_TYPES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`

function paragraph(text: string): string {
  return `<w:p><w:r><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`
}

/** A small but real .docx: [Content_Types].xml, _rels/.rels and word/document.xml. */
function docx(body: string): Buffer {
  const zip = new AdmZip()
  zip.addFile('[Content_Types].xml', Buffer.from(CONTENT_TYPES))
  zip.addFile(
    '_rels/.rels',
    Buffer.from(
      '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'
    )
  )
  zip.addFile(
    'word/document.xml',
    Buffer.from(
      `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}</w:body></w:document>`
    )
  )
  return zip.toBuffer()
}

const PLIEGO_DOCX = docx(
  [
    paragraph('PLIEGO DE CONDICIONES PARTICULARES'),
    paragraph('Objeto: adquisición de etiquetas autoadhesivas &amp; ribbons.'),
    '<w:p><w:r><w:t>Plazo de entrega:</w:t></w:r><w:r><w:tab/><w:t>30 días</w:t></w:r></w:p>',
    '<w:p><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText> PAGE </w:instrText></w:r><w:r><w:t>Garantía de mantenimiento de oferta: no se exige.</w:t></w:r></w:p>',
    '<w:p><w:r><w:delText>texto borrado</w:delText></w:r></w:p>',
  ].join('')
)

// --- Tests --------------------------------------------------------------------

test('a .docx is read as Word, not as "a ZIP without a PDF"', async () => {
  const result = await extractDocumentText(PLIEGO_DOCX, 'https://www.comprasestatales.gub.uy/Pliegos/pedido_1389707.docx')
  assert.equal(result.text !== null && result.format, 'docx')
  assert.ok(result.text)
  assert.ok(result.text.includes('PLIEGO DE CONDICIONES PARTICULARES'))
  assert.ok(result.text.includes('etiquetas autoadhesivas & ribbons'))
  assert.ok(result.text.includes('Plazo de entrega:\t30 días'))
  assert.ok(result.text.includes('Garantía de mantenimiento de oferta'))
  // Field codes and deleted text are not content.
  assert.ok(!result.text.includes('PAGE'))
  assert.ok(!result.text.includes('texto borrado'))
  // Paragraphs become lines.
  assert.ok(result.text.split('\n').length >= 4)
})

test('detected by content, whatever the name (query string, no extension)', async () => {
  const result = await extractDocumentText(PLIEGO_DOCX, 'https://x/descargar?id=12')
  assert.equal(result.text !== null && result.format, 'docx')
})

test('a ZIP containing a .docx (and no PDF) yields the Word text', async () => {
  const zip = new AdmZip()
  zip.addFile('leeme.txt', Buffer.from('ver adjunto'))
  zip.addFile('Pliego particular.docx', PLIEGO_DOCX)
  const result = await extractDocumentText(zip.toBuffer(), 'pliego_1389707.zip')
  assert.equal(result.text !== null && result.format, 'docx')
  assert.ok(result.text?.includes('PLIEGO DE CONDICIONES PARTICULARES'))
})

test('a ZIP with no readable document is zip-empty', async () => {
  const zip = new AdmZip()
  zip.addFile('planos.dwg', Buffer.from('binary'))
  const result = await extractDocumentText(zip.toBuffer(), 'pliego.zip')
  assert.deepEqual(result, { text: null, reason: 'zip-empty' })
})

test('.odt and .rtf are read too (also inside a ZIP)', async () => {
  const odt = new AdmZip()
  odt.addFile('mimetype', Buffer.from('application/vnd.oasis.opendocument.text'))
  odt.addFile(
    'content.xml',
    Buffer.from('<office:document-content><office:body><office:text><text:h>Pliego ODT</text:h><text:p>Requisito<text:tab/>uno</text:p></office:text></office:body></office:document-content>')
  )
  const odtResult = await extractDocumentText(odt.toBuffer(), 'pliego.odt')
  assert.equal(odtResult.text !== null && odtResult.format, 'odt')
  assert.equal(odtResult.text, 'Pliego ODT\nRequisito\tuno')

  const rtf = Buffer.from("{\\rtf1\\ansi{\\fonttbl{\\f0 Arial;}}\\f0 Pliego RTF\\par Garant\\'eda de oferta\\par}", 'latin1')
  const rtfResult = await extractDocumentText(rtf, 'pliego.rtf')
  assert.equal(rtfResult.text !== null && rtfResult.format, 'rtf')
  assert.equal(rtfResult.text, 'Pliego RTF\nGarantía de oferta')

  const zip = new AdmZip()
  zip.addFile('pliego.rtf', rtf)
  const inZip = await extractDocumentText(zip.toBuffer(), 'pliego.zip')
  assert.equal(inZip.text, 'Pliego RTF\nGarantía de oferta')
})

const CFB_MAGIC = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])

test('legacy .doc: best effort when the text is readable', async () => {
  const body =
    'PLIEGO DE CONDICIONES PARTICULARES para la adquisición de etiquetas. ' +
    'Las ofertas se recibirán hasta el día indicado en la convocatoria. ' +
    'Se exige garantía de fiel cumplimiento del contrato por el cinco por ciento.'
  const doc = Buffer.concat([CFB_MAGIC, Buffer.alloc(504), Buffer.from(body, 'utf16le'), Buffer.alloc(64)])
  const result = await extractDocumentText(doc, 'pliego.doc')
  assert.equal(result.text !== null && result.format, 'doc')
  assert.ok(result.text?.includes('garantía de fiel cumplimiento'))
})

test('legacy .doc without readable text is reported (shown in the pliego tab)', async () => {
  const doc = Buffer.concat([CFB_MAGIC, Buffer.from(Array.from({ length: 2000 }, (_, i) => (i * 7919) % 256))])
  assert.deepEqual(await extractDocumentText(doc, 'pliego.doc'), { text: null, reason: 'legacy-doc' })
  // Inside a ZIP the reason is kept.
  const zip = new AdmZip()
  zip.addFile('pliego.doc', doc)
  assert.deepEqual(await extractDocumentText(zip.toBuffer(), 'pliego.zip'), { text: null, reason: 'legacy-doc' })
})

test('same text cap as PDFs', async () => {
  const long = docx(paragraph('a'.repeat(MAX_PLIEGO_CHARS + 500)))
  const result = await extractDocumentText(long, 'largo.docx')
  assert.equal(result.text?.length, MAX_PLIEGO_CHARS)
})

// A real PDF shipped with pdf-parse itself (its own test data).
const SAMPLE_PDF = join(process.cwd(), 'node_modules/pdf-parse/test/data/04-valid.pdf')

test('a PDF inside a ZIP still wins over a .docx (unchanged behaviour)', { skip: !existsSync(SAMPLE_PDF) }, async () => {
  const zip = new AdmZip()
  zip.addFile('b.docx', PLIEGO_DOCX)
  zip.addFile('a.pdf', readFileSync(SAMPLE_PDF))
  const result = await extractDocumentText(zip.toBuffer(), 'pliego.zip')
  assert.equal(result.text !== null && result.format, 'pdf')
  assert.ok((result.text?.length ?? 0) > 0)
})

test('extension helpers', () => {
  assert.equal(extensionOf('https://www.comprasestatales.gub.uy/Pliegos/pedido_1389707.docx'), 'docx')
  assert.equal(extensionOf('/Pliegos/x.DOC?v=2'), 'doc')
  assert.equal(isLegacyWordUrl('/Pliegos/x.doc'), true)
  assert.equal(isLegacyWordUrl('/Pliegos/x.docx'), false)
  assert.equal(isLegacyWordUrl(null), false)
})

test('pdf.js warnings are silenced (production printed "Warning: TT: undefined function…")', { skip: !existsSync(SAMPLE_PDF) }, async () => {
  // A broken startxref makes pdf.js (its in-process worker) warn "Indexing all PDF objects".
  const broken = Buffer.from(readFileSync(SAMPLE_PDF).toString('latin1').replace(/startxref\s+\d+/, 'startxref\n999'), 'latin1')
  const logged: string[] = []
  const original = console.log
  console.log = (...args: unknown[]) => {
    logged.push(args.map(String).join(' '))
  }
  try {
    const result = await extractDocumentText(broken, 'pliego.pdf')
    assert.ok((result.text?.length ?? 0) > 0)
  } finally {
    console.log = original
  }
  assert.deepEqual(logged.filter((l) => l.startsWith('Warning:')), [])
})
