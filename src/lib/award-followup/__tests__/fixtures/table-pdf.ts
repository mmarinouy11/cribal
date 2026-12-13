// A minimal PDF laid out like SICE's report PDFs (acta de apertura): every
// cell is its own text object, and the cells of a row share the same
// baseline. pdf-parse joins same-baseline items WITHOUT a separator, so a row
// "RUT | 216526000014 | BICLIMA SRL" reads "RUT216526000014BICLIMA SRL" — the
// shape the real document gives the parser. Text is WinAnsi (latin1).

export interface PdfCell {
  x: number
  text: string
}

const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)')

/** Rows top to bottom; each row's cells share one baseline. */
export function tablePdf(rows: readonly PdfCell[][]): Buffer {
  let y = 800
  const ops: string[] = []
  for (const row of rows) {
    for (const cell of row) ops.push(`BT /F1 9 Tf 1 0 0 1 ${cell.x} ${y} Tm (${esc(cell.text)}) Tj ET`)
    y -= 14
  }
  const content = ops.join('\n')
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
    `<< /Length ${Buffer.byteLength(content, 'latin1')} >>\nstream\n${content}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
  ]
  let body = '%PDF-1.4\n'
  const offsets: number[] = []
  objects.forEach((obj, i) => {
    offsets.push(Buffer.byteLength(body, 'latin1'))
    body += `${i + 1} 0 obj\n${obj}\nendobj\n`
  })
  const xref = Buffer.byteLength(body, 'latin1')
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  for (const o of offsets) body += `${String(o).padStart(10, '0')} 00000 n \n`
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  // A Buffer over its own ArrayBuffer, like a download (Buffer.from(await
  // response.arrayBuffer())): pdf.js reads the underlying ArrayBuffer, so a
  // pooled or oversized backing store would hand it other bytes.
  const bytes = new Uint8Array(Buffer.byteLength(body, 'latin1'))
  bytes.set(Buffer.from(body, 'latin1'))
  return Buffer.from(bytes.buffer)
}

/** The CD 7044/2026 opening record (1389707) laid out as SICE's report: header, sentence, table, link. */
export function acta7044Pdf(): Buffer {
  const offerer = (rut: string, name: string): PdfCell[] => [
    { x: 40, text: 'RUT' },
    { x: 90, text: rut },
    { x: 200, text: name },
  ]
  return tablePdf([
    [{ x: 40, text: 'Corte Electoral - Corte Electoral' }],
    [{ x: 40, text: '09/12/26' }, { x: 90, text: '12:00 PM' }],
    [{ x: 40, text: 'En el día de la fecha se procede a realizar la apertura de las ofertas de la Compra Directa' }],
    [{ x: 40, text: 'número 7044 de 2026, Adquisición e instalación de equipos de aire acondicionado para' }],
    [{ x: 40, text: 'Montevideo e interior del país según detalle adjunto..' }],
    [{ x: 40, text: 'Presentaron ofertas:' }, { x: 300, text: 'ACTA DE APERTURA' }],
    [{ x: 40, text: 'Tipo' }, { x: 90, text: 'Nro. Documento' }, { x: 200, text: 'Nombre Proveedor' }],
    offerer('216526000014', 'BICLIMA SRL'),
    offerer('130188730018', 'ELDUAYEN VALLEJO PABLO FEDERICO'),
    offerer('215506910017', 'ELECTROAIRE SRL'),
    offerer('215943360014', 'GASTELUMENDI MARQUEZ ALEJANDRO JOSE'),
    [{ x: 40, text: 'Los oferentes podrán consultar las ofertas presentadas ingresando al siguiente enlace' }],
    [{ x: 40, text: 'http://www.comprasestatales.gub.uy/sice/login/1389707' }],
  ])
}
