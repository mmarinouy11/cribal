import assert from 'node:assert/strict'
import test from 'node:test'
import { classifyDocumentReads, networkErrorText, replacedVersionLine, type DocumentRead } from '../generate'

const ok = (name: string): DocumentRead => ({
  kind: 'ok',
  doc: { name, url: `https://www.comprasestatales.gub.uy/Pliegos/${name}`, text: 'texto', pages: null },
})

/** undici's "fetch failed" with the real cause inside (as production logged it). */
function fetchFailed(code: string, message: string): Error {
  const cause = Object.assign(new Error(message), { code })
  return new TypeError('fetch failed', { cause })
}

test('network error text carries the real cause (err.cause.code)', () => {
  assert.equal(
    networkErrorText(fetchFailed('UND_ERR_CONNECT_TIMEOUT', 'Connect Timeout Error')),
    'fetch failed (UND_ERR_CONNECT_TIMEOUT: Connect Timeout Error)'
  )
  assert.equal(networkErrorText(new Error('boom')), 'boom')
  assert.equal(networkErrorText('raro'), 'raro')
})

test('a blocked download is FAILED (retried), never NO_DOCUMENTS', () => {
  const error = networkErrorText(fetchFailed('UND_ERR_CONNECT_TIMEOUT', 'Connect Timeout Error'))
  const r = classifyDocumentReads(1, [{ kind: 'network', name: 'pliego.pdf', error }])
  assert.equal(r.kind, 'network')
  assert.match(r.kind === 'network' ? r.error : '', /pliego\.pdf: fetch failed \(UND_ERR_CONNECT_TIMEOUT/)
  // HTTP errors too, even when another document did read.
  const mixed = classifyDocumentReads(2, [ok('a.pdf'), { kind: 'network', name: 'b.pdf', error: 'HTTP 503' }])
  assert.equal(mixed.kind, 'network')
  assert.match(mixed.kind === 'network' ? mixed.error : '', /1 de 2 documento\(s\): b\.pdf: HTTP 503/)
})

test('NO_DOCUMENTS only without listed documents or without text in any downloaded one', () => {
  assert.deepEqual(classifyDocumentReads(0, []), { kind: 'no-documents', reason: 'la página del llamado no lista documentos' })
  const noText = classifyDocumentReads(2, [
    { kind: 'unreadable', name: 'escaneado.pdf', reason: 'empty' },
    { kind: 'unreadable', name: 'viejo.doc', reason: 'legacy-doc' },
  ])
  assert.equal(noText.kind, 'no-documents')
  assert.match(noText.kind === 'no-documents' ? noText.reason : '', /escaneado\.pdf: empty; viejo\.doc: legacy-doc/)
})

test('readable documents go on; unreadable ones beside them are left out', () => {
  const r = classifyDocumentReads(2, [ok('pliego.pdf'), { kind: 'unreadable', name: 'planos.dwg', reason: 'unsupported' }])
  assert.equal(r.kind, 'ok')
  assert.deepEqual(r.kind === 'ok' ? r.docs.map((d) => d.name) : [], ['pliego.pdf'])
})

test('replaced version: only hash, schema, size and requirement count are logged, never the content', () => {
  const data = { summaryMd: 'Resumen secreto', requirements: [{ key: 'a' }, { key: 'b' }] }
  const line = replacedVersionLine({ sourceHash: 'abcdef0123456789ffff', schemaVersion: 1, data })
  assert.equal(
    line,
    `versión anterior reemplazada (hash abcdef012345, esquema v1, ${JSON.stringify(data).length} bytes, 2 requisito(s))`
  )
  assert.doesNotMatch(line, /Resumen secreto/)
  assert.match(replacedVersionLine({ sourceHash: null, schemaVersion: 2, data: null }), /hash —, esquema v2, 0 bytes, 0 requisito/)
})
