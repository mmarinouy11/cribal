// Run with: npm test (ts-node + Node's built-in test runner).

import assert from 'node:assert/strict'
import test from 'node:test'
import { cleanTenderTitle } from '../tender-title'
import { normalize } from '../../pipeline/normalizer'

test('real feed titles of 14/12: entity decoded, trailing "Publicado: …" dropped', () => {
  assert.equal(cleanTenderTitle('REACTIVOS Publicado:&nbsp;14/12/2026 11:00hs'), 'REACTIVOS')
  assert.equal(
    cleanTenderTitle('Aire acondicionado 9000 btu. pago siif centro aux. guichon publicado:&nbsp;14/12/2026 10:05hs'),
    'Aire acondicionado 9000 btu. pago siif centro aux. guichon'
  )
})

test('a normal title does not change', () => {
  const title = 'Compra Directa 7044/2026 - Adquisición de equipos de aire acondicionado | Corte Electoral'
  assert.equal(cleanTenderTitle(title), title)
})

test('variants: "." instead of ":", NBSP character, spaces, case, no time, separator before it', () => {
  assert.equal(cleanTenderTitle('REACTIVOS  PUBLICADO.  14/12/2026   11:00 hs'), 'REACTIVOS')
  assert.equal(cleanTenderTitle('REACTIVOS Publicado: 14/12/2026 11:00hs'), 'REACTIVOS')
  assert.equal(cleanTenderTitle('Objeto. Recepción de ofertas hasta: 26/11/2026 10:00hs | Publicado: 24/11/2026'), 'Objeto. Recepción de ofertas hasta: 26/11/2026 10:00hs')
  assert.equal(cleanTenderTitle('Pinturas &amp; solventes'), 'Pinturas & solventes')
  // Only a FINAL suffix: "Publicado" in the middle stays (e.g. before "Última Modificación").
  const middle = 'ARTÍCULOS. Recepción de ofertas hasta: 26/11/2026 10:00hs | Publicado: 24/11/2026 14:05hs | Última Modificación: 26/11/2026 10:01hs'
  assert.equal(cleanTenderTitle(middle), middle)
})

test('ingestion stores the clean title and description', () => {
  const tender = normalize({
    title: 'REACTIVOS Publicado:&nbsp;14/12/2026 11:00hs',
    link: 'https://www.comprasestatales.gub.uy/consultas/detalle/id/1395000',
    guid: '1395000',
    pubDate: '',
    content: 'REACTIVOS<br>Publicado:&nbsp;14/12/2026 11:00hs',
    contentSnippet: '',
    sourceFeed: 'f',
  })
  assert.equal(tender.title, 'REACTIVOS')
  assert.equal(tender.description, 'REACTIVOS')
})
