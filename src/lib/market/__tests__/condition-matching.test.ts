// Run with: npm test (ts-node + Node's built-in test runner).
//
// Award lines matched against the CONDITIONS of the pliego (Convenio Marco
// 7/2026 items, real values) and the regression of the exact values of the
// CD 7044/2026 (real fixtures).

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import type { TenderItem } from '@/lib/scraper/arce-parser'
import { groupAwardLines, type MarketLine } from '../award-matching'
import { refineItemMarket } from '../analysis-doc'
import { checkCondition, convertUnit, parseConstraint, type LineMatch } from '../constraints'

const fixture = <T,>(name: string): T => JSON.parse(readFileSync(join(__dirname, 'fixtures', name), 'utf8')) as T
const items = fixture<TenderItem[]>('cm-7-2026-items.json')
const block18 = fixture<MarketLine[]>('7044-18000-btu.json')
const item = (n: number) => {
  const found = items.find((i) => i.itemNumber === n)
  assert.ok(found)
  return found
}

/** The match summary (met / total / failures), without the per-condition detail. */
const core = (m: LineMatch | undefined) => m && { met: m.met, total: m.total, failures: m.failures }

let seq = 0
/** An award line of the item's article with the given characteristics. */
const award = (it: TenderItem, characteristics: Record<string, string>): MarketLine => ({
  ...block18[1],
  articleCode: it.articleCode,
  name: it.name,
  characteristics,
  awardId: `A${++seq}`,
})

test('units: W/KW, L/ML, CM/M, MES/AÑO; other families are not comparable', () => {
  assert.equal(convertUnit(1.5, 'KW', 'W'), 1500)
  assert.equal(convertUnit(1.2, 'L', 'ML'), 1200)
  assert.equal(convertUnit(0.6, 'M', 'CM'), 60)
  assert.equal(convertUnit(2, 'AÑO', 'MES'), 24)
  assert.equal(convertUnit(5, 'W', 'L'), null)
  assert.equal(convertUnit(2, null, null), 2)
})

test('checkCondition: GTE with units, RANGE with decimal comma, ONE_OF, LT, EQ', () => {
  assert.equal(checkCondition(parseConstraint('Mayor o igual a 1200 W'), '1,5 KW'), 'met')
  assert.equal(checkCondition(parseConstraint('Mayor o igual a 1200 W'), '900 W'), 'failed')
  assert.equal(checkCondition(parseConstraint('Rango de 20 a 32 L'), '20,5 L'), 'met')
  assert.equal(checkCondition(parseConstraint('Rango de 20 a 32 L'), '32,5 L'), 'failed')
  assert.equal(checkCondition(parseConstraint('Rango de 400 a 900 W'), '0,8 KW'), 'met')
  assert.equal(checkCondition(parseConstraint('Valores posibles: CUARZO, HALOGENA'), 'Halógena'), 'met')
  assert.equal(checkCondition(parseConstraint('Valores posibles: CUARZO, HALOGENA'), 'OLEO'), 'failed')
  assert.equal(checkCondition(parseConstraint('Menor a 1200 ML'), '1 L'), 'met')
  assert.equal(checkCondition(parseConstraint('Menor a 1200 ML'), '1,2 L'), 'failed') // not < 1.200 ML
  assert.equal(checkCondition(parseConstraint('Mayor o igual a 8 AÑO'), '96 MES'), 'met')
  assert.equal(checkCondition(parseConstraint('Mayor o igual a 8 AÑO'), '5 AÑOS'), 'failed')
  assert.equal(checkCondition(parseConstraint('Menor o igual a 2'), '2'), 'met')
  assert.equal(checkCondition(parseConstraint('Si'), 'SI'), 'met')
  assert.equal(checkCondition(parseConstraint('POLVO Y LIQUIDOS'), 'Polvo y líquidos'), 'met')
  assert.equal(checkCondition(parseConstraint('Mayor o igual a 1200 W'), 'ALTA'), 'unknown')
})

test('aspiradora: comparable when the reported values meet the conditions; "coincide en 3 de 5"', () => {
  const it = item(4)
  const meets = award(it, { Potencia: '1,5 KW', 'Capacidad del deposito': '25 L', Tipo: 'Polvo y líquidos' })
  const weak = award(it, { Potencia: '900 W', 'Capacidad del deposito': '25 L' })
  const silent = award(it, {}) // reports nothing: not disqualified
  const g = groupAwardLines(it, [meets, weak, silent])
  assert.deepEqual(
    g.exact.map((l) => [l.awardId, core(l.match)]),
    [
      [meets.awardId, { met: 3, total: 5, failures: [] }],
      [silent.awardId, { met: 0, total: 5, failures: [] }],
    ]
  )
  assert.deepEqual(
    g.sameArticle.map((l) => [l.awardId, l.match?.failures]),
    [[weak.awardId, ['Potencia 900 W no cumple ≥ 1.200 W']]]
  )
})

test('estufa (RANGE + ONE_OF), procesadora (LT), termotanque (GTE años), anafe (LTE, EQ, ANY/EMPTY ignored)', () => {
  const estufa = groupAwardLines(item(23), [
    award(item(23), { Potencia: '0,8 KW', Tipo: 'Halógena' }),
    award(item(23), { Potencia: '1.500 W', Tipo: 'CUARZO' }),
    award(item(23), { Tipo: 'OLEO' }),
  ])
  assert.equal(estufa.exact.length, 1)
  assert.deepEqual(
    estufa.sameArticle.map((l) => l.match?.failures),
    [['Potencia 1.500 W no cumple 400–900 W'], ['Tipo: oleo no cumple cuarzo o halogena']]
  )

  const procesadora = groupAwardLines(item(63), [
    award(item(63), { 'Capacidad bowl': '1 L' }),
    award(item(63), { 'Capacidad bowl': '1,2 L' }),
  ])
  assert.equal(procesadora.exact.length, 1)
  assert.deepEqual(procesadora.sameArticle[0].match?.failures, ['Capacidad bowl 1,2 L no cumple < 1.200 ML'])

  const termotanque = groupAwardLines(item(78), [
    award(item(78), { 'Garantia del tanque': '96 MES' }),
    award(item(78), { 'Garantia del tanque': '5 AÑOS' }),
  ])
  assert.equal(termotanque.exact.length, 1)
  assert.deepEqual(termotanque.sameArticle[0].match?.failures, ['Garantia del tanque 5 AÑO no cumple ≥ 8 AÑO'])

  // Marca "Sin restricciones" and the empty values never filter.
  const anafe = groupAwardLines(item(1), [
    award(item(1), { 'Numero de hornallas': '2', 'A supergas': 'SI', Marca: 'ENXUTA', Empotrable: 'No' }),
    award(item(1), { 'Numero de hornallas': '4' }),
  ])
  assert.deepEqual(core(anafe.exact[0].match), { met: 2, total: 3, failures: [] })
  assert.deepEqual(anafe.sameArticle[0].match?.failures, ['Numero de hornallas 4 no cumple ≤ 2'])
})

test('regression, CD 7044/2026: the exact value "18000 BTU / H" groups exactly as before', () => {
  const it: TenderItem = {
    itemNumber: 1,
    name: 'EQUIPO DE AIRE ACONDICIONADO SPLIT',
    articleCode: '4472',
    quantity: '7,00 UNIDAD',
    unit: 'UNIDAD',
    characteristics: { Potencia: '18000 BTU / H' },
  }
  const other = { ...block18[2], awardId: 'X24', characteristics: { Potencia: '24000 BTU / H' } }
  const unknown = { ...block18[3], awardId: 'X0', characteristics: {} }
  const g = groupAwardLines(it, [...block18, other, unknown])
  // All 8 real 18.000 BTU lines stay exact (newest first, as before) …
  assert.deepEqual(
    g.exact.map((l) => l.unitPriceNoTax),
    [21303.27, 17614.75, 18720, 5500, 20491.8, 22688.53, 83579.42, 18110.66]
  )
  assert.ok(g.exact.every((l) => l.match?.failures.length === 0 && l.match.met === 1))
  // … and an exact value still requires the award to report it.
  assert.deepEqual(
    g.sameArticle.map((l) => [l.awardId, l.match?.failures]),
    [
      ['X24', ['Potencia 24.000 BTU/h no cumple 18.000 BTU/h']],
      ['X0', ['Potencia: no informada']],
    ]
  )
  // Read-time regrouping keeps the real reference of the block.
  const refined = refineItemMarket({ item: it, exact: g.exact, sameArticle: g.sameArticle, excluded: [], reference: null, sameArticleReference: null })
  assert.equal(refined.reference?.median, 19605.9)
  assert.equal(refined.reference?.n, 6)
  assert.equal(refined.sameArticle.length, 2)
})
