// Run with: npm test (ts-node + Node's built-in test runner).

import assert from 'node:assert/strict'
import test from 'node:test'
import { isGenericText, parseClosingFromText } from '../generic-text'
import { parseTenderDetail } from '../../scraper/arce-parser'
import { isClosingInPast } from '../../dates'

// --- "generic text" detection ---------------------------------------------

test('1787/2026 RSS text is flagged as generic', () => {
  // Title names a broad umbrella ("artículos de almacenes - papelería"); the real
  // object (etiquetas autoadhesivas) is only in the detail items. The trigger-word
  // + short-description rule alone did not catch this title, so the criteria were
  // extended with generic-category words ("almacen", "papeleria").
  assert.equal(
    isGenericText('ADQUISICIÓN ARTÍCULOS DE ALMACENES - PAPELERIA', 'Según detalle'),
    true
  )
})

test('text referencing attached documentation is generic', () => {
  assert.equal(isGenericText('Adquisición de insumos', 'Ver pliego adjunto'), true)
  assert.equal(isGenericText('Compra', 'Según especificaciones técnicas del anexo'), true)
})

test('a short description is generic', () => {
  assert.equal(isGenericText('Compra', 'Varios'), true)
})

test('triggers match whole words, tolerating a plural suffix', () => {
  // Plural forms of the trigger words are flagged (optional "s"/"es" suffix).
  assert.equal(isGenericText('Compra de insumos', 'Ver documentos adjuntos'), true)
  assert.equal(isGenericText('Compra de insumos', 'Según los anexos del llamado'), true)
  assert.equal(isGenericText('Compra de insumos', 'Según los pliegos publicados'), true)
  assert.equal(
    isGenericText(
      'Adquisición de artículos de almacenes para el hospital',
      'Reposición de stock general de artículos de almacenes para el hospital durante el período anual completo'
    ),
    true
  )
})

test('a longer word that merely contains a trigger is NOT flagged ("almacenamiento")', () => {
  assert.equal(
    isGenericText(
      'Servicio de almacenamiento de datos',
      'Contratación de un servicio de almacenamiento de datos en la nube por veinticuatro meses con soporte técnico'
    ),
    false
  )
})

test('a specific, rich description is NOT generic (precision)', () => {
  assert.equal(
    isGenericText(
      'Servicio de limpieza integral de oficinas',
      'Contratación de servicio de limpieza integral para oficinas centrales por doce meses con personal propio y maquinaria industrial incluida'
    ),
    false
  )
})

// --- closing date parsed from RSS text (no network) ------------------------

test('parseClosingFromText reads "Recepción de ofertas hasta"', () => {
  const closed = parseClosingFromText('Objeto X. Recepción de ofertas hasta 10/01/2020 15:00hs')
  assert.ok(closed !== null)
  assert.equal(closed?.getFullYear(), 2020)
  assert.equal(parseClosingFromText('Sin fecha de cierre en el texto'), null)
})

test('1787/2026 is dropped as closed on 27/11 (before the AI), by its RSS text', () => {
  // Real RSS text of 1787/2026: closes 26/11 10:00, evaluated on the 27/11 run.
  const rss =
    'ADQUISICIÓN ARTÍCULOS DE ALMACENES - PAPELERIA. Recepción de ofertas hasta: 26/11/2026 10:00hs | Publicado: 24/11/2026 14:05hs | Última Modificación: 26/11/2026 10:01hs'
  const closing = parseClosingFromText(rss)
  assert.ok(closing !== null)
  // The pipeline's closed-filter drops it: closing is in the past at run time.
  const runNow = new Date(Date.UTC(2026, 10, 27, 15, 0, 0)) // 27/11 12:00 Montevideo
  assert.equal(isClosingInPast(closing as Date, runNow), true)
})

test('an RSS text without a closing date is not dropped (unknown = pass through)', () => {
  assert.equal(parseClosingFromText('Compra de insumos varios, ver pliego adjunto'), null)
})

// --- detail items of the 1787 fixture (ETIQUETA, codes 100160/122651) ------

test('detail call-view yields the real etiqueta items and article codes', () => {
  const html = `<html><body>
    <div class="desc-item">
      <h3><span class="buy-item-title-small">Ítem Nº 1</span> ETIQUETA AUTOADHESIVA DE VINILO <span class="cod-art">(Cód. Artículo 100160)</span></h3>
      <ul class="list-inline"><li>Cantidad:</li><li><strong>500,00 UNIDAD</strong></li></ul>
    </div>
    <div class="desc-item">
      <h3><span class="buy-item-title-small">Ítem Nº 2</span> ETIQUETA AUTOADHESIVA TÉRMICA <span class="cod-art">(Cód. Artículo 122651)</span></h3>
      <ul class="list-inline"><li>Cantidad:</li><li><strong>200,00 UNIDAD</strong></li></ul>
    </div>
  </body></html>`
  const items = parseTenderDetail(html).items
  const codes = items.map((i) => i.articleCode)
  assert.deepEqual(codes, ['100160', '122651'])
  assert.ok(items.every((i) => i.name.startsWith('ETIQUETA AUTOADHESIVA')))
})
