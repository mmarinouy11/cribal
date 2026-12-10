// Run with: npm test (ts-node + Node's built-in test runner).
// Fixtures: trimmed ARCE pages from the market:sample outputs (see fixtures/README.md).

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { awardLineKind, currencyFromName, parseAdjudicationDetail, parseAwardLines, parseTenderDetail } from '../arce-parser'

const fixture = (name: string) => readFileSync(join(__dirname, 'fixtures', name), 'utf8')

test('BICLIMA 1383180: every list is read — items 5–6 keep quantity and unit price', () => {
  const lines = parseAwardLines(fixture('award-1383180.html'))
  assert.equal(lines.length, 2)
  const [l5, l6] = lines
  assert.equal(l5.itemNumber, 5)
  assert.equal(l5.articleCode, '17384')
  assert.equal(l5.name, 'ACONDICIONADOR DE AIRE')
  assert.deepEqual(l5.characteristics, { Potencia: '9000 BTU / H', Tipo: 'SPLIT' })
  assert.equal(l5.variation, 'MIDEA MSAF-09 tecnología ON-OFF')
  assert.deepEqual(l5.supplier, { name: 'BICLIMA S.A.', rut: '216543210018' })
  assert.equal(l5.quantity, 2)
  assert.equal(l5.unit, 'UNIDAD')
  assert.equal(l5.unitPriceNoTax, 9500)
  assert.equal(l5.totalWithTax, 23180)
  assert.equal(l5.currency, 'UYU')
  assert.equal(l5.kind, 'article')
  assert.equal(l6.unitPriceNoTax, 10300)
  assert.equal(l6.characteristics.Potencia, '12000 BTU / H')
})

test('BICLIMA 1383180: block 5 opens "Ítem Nº 2", block 6 opens "Ítem Nº 3" — decoys titled 5 / 6 are ignored', () => {
  const [l5, l6] = parseAwardLines(fixture('award-1383180.html'))
  assert.equal(l5.characteristics.Potencia, '9000 BTU / H')
  assert.equal(l6.characteristics.Potencia, '12000 BTU / H')
})

test('characteristics come from THAT block only (the participants table after the last item is not read)', () => {
  const [, l6] = parseAwardLines(fixture('award-1383180.html'))
  assert.equal(Object.keys(l6.characteristics).length, 2)
  assert.ok(!Object.values(l6.characteristics).some((v) => v.includes('BICLIMA') || v.includes('FRIO SUR')))
})

test('the legacy per-item view gets the prices too (they were lost before)', () => {
  const detail = parseAdjudicationDetail(fixture('award-1383180.html'))
  assert.deepEqual(
    detail.adjudicatedItems.map((i) => [i.itemNumber, i.unitPriceNoTax, i.unit]),
    [
      [5, 9500, 'UNIDAD'],
      [6, 10300, 'UNIDAD'],
    ]
  )
  assert.equal(detail.lines.length, 2)
  assert.equal(detail.participants.length, 2)
})

test('MTOP 37/2026: several variation lines and several suppliers for one item stay separate', () => {
  const lines = parseAwardLines(fixture('award-mtop-37-2026.html'))
  assert.deepEqual(
    lines.map((l) => [l.supplier.name, l.variation, l.quantity, l.unitPriceNoTax]),
    [
      ['MUEBLES DEL ESTE SA', 'MADISON 2502 respaldo alto', 20, 6200],
      ['MUEBLES DEL ESTE SA', 'MADISON 2501 respaldo medio', 10, 5400],
      ['OFIMAX LTDA', 'ERGO PLUS negra', 25, 6380],
    ]
  )
  assert.ok(lines.every((l) => l.itemNumber === 1 && l.articleCode === '4021' && l.characteristics.Color === 'NOGAL'))
})

test('LA 9/2026 (1380406): labour charges and hourly lines are kept but not articles', () => {
  const lines = parseAwardLines(fixture('award-la-9-2026-1380406.html'))
  assert.deepEqual(
    lines.map((l) => [l.kind, l.unitPriceNoTax, l.unit]),
    [
      ['article', 1250000, 'UNIDAD'],
      ['labour_charges', 320000, 'UNIDAD'],
      ['hourly', 1500, 'HORA'],
    ]
  )
})

test('CD 268/2026: KG / M2 / M3 units and presentation / size characteristics', () => {
  const lines = parseAwardLines(fixture('award-1385411.html'))
  assert.deepEqual(
    lines.map((l) => [l.itemNumber, l.unit, l.unitPriceNoTax]),
    [
      [1, 'KG', 18.5],
      [2, 'M2', 410],
      [3, 'M3', 5600],
    ]
  )
  assert.deepEqual(lines[0].characteristics, { Presentación: 'BOLSA', 'Medida presentación': '20 KG' })
  assert.equal(lines[1].characteristics['Largo x ancho'], '60 X 60 CM X CM')
  assert.deepEqual(lines[2].characteristics, { Medida: '1.40 X 1.40 X 0.50 M', Diametro: '8 MM' })
})

test('Fiscalía: MIPYME preference and dollar prices', () => {
  const [line] = parseAwardLines(fixture('award-fiscalia.html'))
  assert.equal(line.mipyme, 'MIPYMES (Mediana)')
  assert.equal(line.variation, 'LENOVO ThinkPad E14')
  assert.equal(line.currency, 'USD')
  assert.equal(line.unitPriceNoTax, 1250)
  assert.equal(line.kind, 'article')
})

test('tender 1389707 (7044/2026): characteristics come from the modal each item opens', () => {
  const { items } = parseTenderDetail(fixture('tender-1389707-llamado.html'))
  assert.deepEqual(
    items.map((i) => [i.itemNumber, i.characteristics?.Potencia, i.currency, i.quantity]),
    [
      [1, '18000 BTU / H', 'UYU', '7,00 UNIDAD'],
      [2, '24000 BTU / H', 'UYU', '7,00 UNIDAD'],
      [3, '12000 BTU / H', 'UYU', '7,00 UNIDAD'],
    ]
  )
  assert.deepEqual(items[0].characteristics, { Potencia: '18000 BTU / H', Tipo: 'SPLIT' })
})

test('tender 1389472 (90044/2026): no openers — consistent modal numbers link items 1–8', () => {
  const { items } = parseTenderDetail(fixture('tender-1389472-llamado.html'))
  const sizes = ['12000 BTU / H', '9000 BTU / H', '18000 BTU / H', '24000 BTU / H']
  assert.deepEqual(
    items.map((i) => [i.itemNumber, i.articleCode, i.characteristics?.Potencia]),
    [...sizes.map((s, k) => [k + 1, '17384', s]), ...sizes.map((s, k) => [k + 5, '8441', s])]
  )
})

test('tender pages: inconsistent modal numbers are never used (no wrong attachment)', () => {
  const block = (n: number) =>
    `<div class="desc-item"><h3><span class="buy-item-title-small">Ítem Nº ${n}</span> AIRE <span class="cod-art">(Cód. Artículo 17384)</span></h3><ul class="list-inline"><li>Cantidad:</li><li>1,00 UNIDAD</li></ul></div>`
  const modal = (id: string, n: number, v: string) =>
    `<div class="modal" id="${id}"><h4>Características del Ítem Nº ${n}</h4><table><tr><td>Potencia</td><td>${v}</td></tr></table></div>`
  // Two modals titled "Nº 1": ambiguous → nothing attached.
  const dup = parseTenderDetail(`${block(1)}${block(2)}${modal('a', 1, '9000 BTU / H')}${modal('b', 1, '12000 BTU / H')}`)
  assert.deepEqual(dup.items.map((i) => i.characteristics), [{}, {}])
  // A modal numbered for an item that is not on the page → nothing attached.
  const stray = parseTenderDetail(`${block(1)}${modal('a', 1, '9000 BTU / H')}${modal('b', 7, '12000 BTU / H')}`)
  assert.deepEqual(stray.items.map((i) => i.characteristics), [{}])
})

test('award 1393634: items 1–4 with 18000/9000 and their prices (openers via href)', () => {
  const lines = parseAwardLines(fixture('award-1393634.html'))
  assert.deepEqual(
    lines.map((l) => [l.itemNumber, l.characteristics.Potencia, l.unitPriceNoTax, l.supplier.name]),
    [
      [1, '18000 BTU / H', 21900, 'FRIO SUR SRL'],
      [2, '9000 BTU / H', 11200, 'FRIO SUR SRL'],
      [3, '18000 BTU / H', 20500, 'CLIMA NORTE SA'],
      [4, '9000 BTU / H', 10000, 'CLIMA NORTE SA'],
    ]
  )
})

test('award pages never link by number: a block without opener gets no characteristics', () => {
  const html = `<div class="desc-item"><h3><span class="buy-item-title-small">Ítem Nº 1</span> AIRE <span class="cod-art">(Cód. Artículo 17384)</span></h3><h4 class="provider-name">Proveedor: <strong>X</strong></h4><ul class="list-inline"><li>Cantidad:</li><li>1,00 UNIDAD</li><li>Precio unitario sin impuestos:</li><li>$ 10,00</li></ul></div>
    <div class="modal" id="m1"><h4>Características del Ítem Nº 1</h4><table><tr><td>Potencia</td><td>9000 BTU / H</td></tr></table></div>`
  assert.deepEqual(parseAwardLines(html)[0].characteristics, {})
})

test('LA 9/2026 call view parses name, quantity and unit correctly', () => {
  const { items } = parseTenderDetail(fixture('call-la-9-2026.html'))
  assert.deepEqual(
    items.map((i) => [i.name, i.quantity, i.unit]),
    [['DEMOLICION', '1,00 UNIDAD', 'UNIDAD']]
  )
})

test('line kinds and currency names', () => {
  assert.equal(awardLineKind({ variation: 'Monto imponible LLSS', name: 'OBRA', unitPriceNoTax: 1 }), 'labour_charges')
  assert.equal(awardLineKind({ variation: null, name: 'LEYES SOCIALES', unitPriceNoTax: 1 }), 'labour_charges')
  assert.equal(awardLineKind({ variation: 'Costo hora de técnico', name: 'SOPORTE', unitPriceNoTax: 1 }), 'hourly')
  assert.equal(awardLineKind({ variation: 'Marca X', name: 'SILLA', unitPriceNoTax: null }), 'other')
  assert.equal(awardLineKind({ variation: 'Marca X', name: 'SILLA', unitPriceNoTax: 10 }), 'article')
  assert.equal(currencyFromName('Pesos Uruguayos'), 'UYU')
  assert.equal(currencyFromName('Dólares Americanos'), 'USD')
  assert.equal(currencyFromName('Euros'), 'EUR')
  assert.equal(currencyFromName('Unidades Indexadas'), 'UI')
  assert.equal(currencyFromName(''), null)
})

test('heading prefix variants are stripped from the name ("Ítem Nro. 1", decomposed accent)', () => {
  const html = (h: string) =>
    `<div class="desc-item"><h3>${h} <span class="cod-art">(Cód. Artículo 30512)</span></h3><ul class="list-inline"><li>Cantidad:</li><li>1,00 UNIDAD</li></ul></div>`
  assert.equal(parseTenderDetail(html('Ítem Nro. 1 DEMOLICION')).items[0].name, 'DEMOLICION')
  assert.equal(parseTenderDetail(html('Ítem Nº 1 DEMOLICION')).items[0].name, 'DEMOLICION')
})
