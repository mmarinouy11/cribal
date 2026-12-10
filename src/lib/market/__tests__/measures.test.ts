// Run with: npm test (ts-node + Node's built-in test runner).
//
// Convenio Marco 7/2026, ítem 5 ASPIRADORA (real conditions) and its real
// awards: their characteristics never use the pliego's labels, but the offered
// text often carries the measures.

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import type { TenderItem } from '@/lib/scraper/arce-parser'
import { groupAwardLines, type MarketLine } from '../award-matching'
import { extractMeasures } from '../measures'

const fixture = <T,>(name: string): T => JSON.parse(readFileSync(join(__dirname, 'fixtures', name), 'utf8')) as T
const more = fixture<TenderItem[]>('cm-7-2026-more-items.json')
const awards = fixture<{ aspiradora: MarketLine[]; estufa: MarketLine[] }>('cm-7-2026-awards.json')
const aspiradora5 = more.find((i) => i.itemNumber === 5) as TenderItem

const m = (text: string) => extractMeasures(text).map((x) => [x.value, x.unit, x.warranty])

test('extractMeasures: number + unit, glued or apart, decimal comma or point, warranty context', () => {
  assert.deepEqual(m('INGCO 12 L, 1000 W, para agua y polvo, garantía 1 año'), [
    [12, 'L', false],
    [1000, 'W', false],
    [1, 'AÑO', true],
  ])
  assert.deepEqual(m('CUORI - RPC. Mod. CUO7018. 2L, 1600W. Garantía 1 año.'), [
    [2, 'L', false],
    [1600, 'W', false],
    [1, 'AÑO', true],
  ])
  assert.deepEqual(m('1,5 KW · 18000 BTU/H · 0.5 l · 1.200 W · 6 meses de garantía · 650 m3/h · 2,5 kg · 60 cm · 9000 Pa'), [
    [1.5, 'KW', false],
    [18000, 'BTU/H', false],
    [0.5, 'L', false],
    [1200, 'W', false],
    [6, 'MES', true],
    [650, 'M3/H', false],
    [2.5, 'KG', false],
    [60, 'CM', false],
    [9000, 'PA', false],
  ])
  assert.deepEqual(m('Estufa Halógena Punktal PK-2220 CF Giratoria'), []) // model codes are not measures
  assert.deepEqual(m('Modelo AR18 / X-1200W2'), [])
  assert.deepEqual(m(''), [])
})

test('ítem 5: INGCO out by power, CUORI out by capacity, the one without text stays (no data)', () => {
  const g = groupAwardLines(aspiradora5, awards.aspiradora)
  assert.deepEqual(
    g.sameArticle.map((l) => [l.supplier.name, l.match?.failures]),
    [
      ['MENASOL', ['Potencia 1.000 W (según lo ofrecido) no cumple ≥ 1.200 W']],
      ['WALAN', ['Capacidad del deposito 2 L (según lo ofrecido) no cumple 3–19 L']],
    ]
  )
  assert.deepEqual(
    g.exact.map((l) => [l.supplier.name, l.match?.verifiable, l.match?.inferred]),
    [['CINAMON', 0, 0]]
  )
  // INGCO: 12 L and "garantía 1 año" (12 MES) met, 1000 W failed — all "según lo ofrecido".
  const ingco = g.sameArticle[0].match
  assert.deepEqual(
    ingco?.checks?.filter((c) => c.status !== 'no-data').map((c) => [c.label, c.status, c.value, c.inferred]),
    [
      ['Potencia', 'failed', '1.000 W', true],
      ['Capacidad del deposito', 'met', '12 L', true],
      ['Garantia', 'met', '1 AÑO', true],
    ]
  )
  assert.equal(ingco?.verifiable, 3)
})

test('no inference when the dimension is not unique among the item\'s conditions', () => {
  const twoVolumes: TenderItem = {
    ...aspiradora5,
    characteristics: { 'Capacidad del deposito': 'Rango de 3 a 19 L', 'Capacidad de agua': 'Mayor o igual a 1 L' },
  }
  const g = groupAwardLines(twoVolumes, [awards.aspiradora[1]]) // "2L": capacity or water?
  assert.equal(g.exact.length, 1)
  assert.equal(g.exact[0].match?.verifiable, 0)
})

test('Punktal (ESTUFA ELECTRICA, ítem 25): the model code is not a power; nothing measured is inferred', () => {
  const estufa25 = more.find((i) => i.itemNumber === 25) as TenderItem
  const agrourbano = groupAwardLines(estufa25, awards.estufa).exact.find((l) => l.supplier.name === 'AGROURBANO SRL')
  const potencia = agrourbano?.match?.checks?.find((c) => c.label === 'Potencia')
  assert.deepEqual(potencia, { label: 'Potencia', condition: '1.701–2.200 W', status: 'no-data', value: null, inferred: false })
})
