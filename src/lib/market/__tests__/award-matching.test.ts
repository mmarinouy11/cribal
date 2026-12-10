// Run with: npm test (ts-node + Node's built-in test runner).

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { parseAwardLines, type AwardLine, type TenderItem } from '../../scraper/arce-parser'
import {
  characteristicsLabel,
  displayCharacteristicValue,
  groupAwardLines,
  keyCharacteristics,
  normalizeCharacteristicValue,
  normalizeUnit,
  parseLooseNumber,
  referenceStats,
  type MarketLine,
} from '../award-matching'

let seq = 0
/** Grouped lines without the `match` details groupAwardLines adds (compared apart). */
const bare = (lines: MarketLine[]): MarketLine[] => lines.map(({ match: _match, ...l }) => l)

function line(over: Partial<MarketLine> = {}): MarketLine {
  seq++
  const base: AwardLine = {
    itemNumber: 1,
    articleCode: '17384',
    name: 'ACONDICIONADOR DE AIRE',
    characteristics: { Potencia: '18000 BTU / H' },
    variation: null,
    mipyme: null,
    supplier: { name: `PROV ${seq}`, rut: null },
    quantity: 1,
    unit: 'UNIDAD',
    unitPriceNoTax: 10000,
    totalWithTax: 12200,
    currency: 'UYU',
    kind: 'article',
  }
  return { ...base, awardId: `A${seq}`, url: `https://x/${seq}`, date: '2026-10-01T00:00:00.000Z', organismo: 'ASSE', ...over }
}

const item: TenderItem = {
  itemNumber: 1,
  name: 'EQUIPO DE AIRE ACONDICIONADO SPLIT',
  articleCode: '17384',
  quantity: '7,00 UNIDAD',
  unit: 'UNIDAD',
  characteristics: { Potencia: '18000 BTU / H', Color: 'BLANCO' },
  currency: 'UYU',
}

test('numbers as ARCE writes them', () => {
  assert.equal(parseLooseNumber('18.000'), 18000)
  assert.equal(parseLooseNumber('18000'), 18000)
  assert.equal(parseLooseNumber('1.40'), 1.4)
  assert.equal(parseLooseNumber('0.50'), 0.5)
  assert.equal(parseLooseNumber('2,50'), 2.5)
  assert.equal(parseLooseNumber('1.234,5'), 1234.5)
  assert.equal(parseLooseNumber('abc'), null)
})

test('characteristic values are normalised for matching', () => {
  assert.equal(normalizeCharacteristicValue('18000 BTU / H'), 'btu_h:18000')
  assert.equal(normalizeCharacteristicValue('18.000 BTU/h'), 'btu_h:18000')
  assert.equal(normalizeCharacteristicValue('60 X 60 CM X CM'), '60x60cm')
  assert.equal(normalizeCharacteristicValue('1.40 X 1.40 X 0.50 M'), '1.4x1.4x0.5m')
  assert.equal(normalizeCharacteristicValue('20 KG'), 'kg:20')
  assert.equal(normalizeCharacteristicValue('8 MM'), 'mm:8')
  assert.equal(normalizeCharacteristicValue('BOLSA'), 'bolsa')
  assert.equal(normalizeCharacteristicValue('Bolsa '), 'bolsa')
  assert.equal(normalizeCharacteristicValue('12'), '12')
})

test('key characteristics ignore colour (and brand/model) but keep everything else', () => {
  const keys = keyCharacteristics({ Potencia: '18000 BTU / H', Color: 'NOGAL', Presentación: 'BOLSA', Marca: 'X' })
  assert.deepEqual([...keys], [
    ['potencia', 'btu_h:18000'],
    ['presentacion', 'bolsa'],
  ])
  assert.equal(keyCharacteristics(undefined).size, 0)
})

test('units are compared through aliases', () => {
  assert.equal(normalizeUnit('Unidades'), 'UNIDAD')
  assert.equal(normalizeUnit('UNIDAD'), 'UNIDAD')
  assert.equal(normalizeUnit('Kilogramos'), 'KG')
  assert.equal(normalizeUnit('m2'), 'M2')
  assert.equal(normalizeUnit('GLOBAL'), 'GLOBAL')
  assert.equal(normalizeUnit(null), null)
  assert.equal(normalizeUnit('  '), null)
})

test('exact = same code and same key characteristics; colour differences do not matter', () => {
  const a = line({ characteristics: { Potencia: '18.000 BTU/h', Color: 'GRIS' } })
  const g = groupAwardLines(item, [a])
  assert.deepEqual(bare(g.exact), [a])
  assert.equal(g.sameArticle.length, 0)
})

test('sameArticle = same code with different or unknown characteristics', () => {
  const other = line({ characteristics: { Potencia: '9000 BTU / H' } })
  const unknown = line({ characteristics: {} })
  const g = groupAwardLines(item, [other, unknown])
  assert.equal(g.exact.length, 0)
  assert.deepEqual(new Set(bare(g.sameArticle)), new Set([other, unknown]))
})

test('a tender item without key characteristics matches every priced line of its code exactly', () => {
  const plainItem: TenderItem = { ...item, characteristics: { Color: 'BLANCO' } }
  const a = line({ characteristics: { Potencia: '9000 BTU / H' } })
  assert.deepEqual(bare(groupAwardLines(plainItem, [a]).exact), [a])
  // Old-shape item (no characteristics field at all) behaves the same.
  const oldShape: TenderItem = { itemNumber: 1, name: 'X', articleCode: '17384', quantity: null, unit: null }
  assert.deepEqual(bare(groupAwardLines(oldShape, [a]).exact), [a])
})

test('other article codes are dropped; no code on the tender item → nothing', () => {
  const g = groupAwardLines(item, [line({ articleCode: '999' })])
  assert.deepEqual(g, { exact: [], sameArticle: [], excluded: [] })
  assert.deepEqual(groupAwardLines({ ...item, articleCode: null }, [line()]), { exact: [], sameArticle: [], excluded: [] })
})

test('excluded: labour charges, hourly, unpriced, other unit, other currency', () => {
  const labour = line({ kind: 'labour_charges' })
  const hourly = line({ kind: 'hourly', unit: 'HORA' })
  const other = line({ kind: 'other', unitPriceNoTax: null })
  const kg = line({ unit: 'KG' })
  const usd = line({ currency: 'USD' })
  const g = groupAwardLines(item, [labour, hourly, other, kg, usd])
  assert.equal(g.exact.length + g.sameArticle.length, 0)
  assert.deepEqual(
    g.excluded.map((e) => [e.line, e.reason]),
    [
      [labour, 'kind'],
      [hourly, 'kind'],
      [other, 'no_price'],
      [kg, 'unit'],
      [usd, 'currency'],
    ]
  )
})

test('unknown tender unit or currency does not exclude', () => {
  const loose: TenderItem = { ...item, unit: null, currency: null }
  const g = groupAwardLines(loose, [line({ unit: 'KG' }), line({ currency: 'USD' })])
  assert.equal(g.exact.length, 2)
})

test('each group is newest first, undated last', () => {
  const old = line({ date: '2025-01-01T00:00:00.000Z' })
  const recent = line({ date: '2026-11-20T00:00:00.000Z' })
  const undated = line({ date: null })
  const mid = line({ date: '2026-03-01T00:00:00.000Z' })
  assert.deepEqual(bare(groupAwardLines(item, [old, undated, recent, mid]).exact), [recent, mid, old, undated])
})

test('stats: median, last (newest), min–max and n, per unit + currency', () => {
  const lines = [
    line({ unitPriceNoTax: 100, date: '2026-01-01T00:00:00.000Z' }),
    line({ unitPriceNoTax: 300, date: '2026-06-01T00:00:00.000Z' }),
    line({ unitPriceNoTax: 200, date: '2026-03-01T00:00:00.000Z' }),
    line({ unitPriceNoTax: 400, date: null }),
    line({ unitPriceNoTax: 999, currency: 'USD' }),
    line({ unitPriceNoTax: 5, kind: 'labour_charges' }),
    line({ unitPriceNoTax: null, kind: 'other' }),
  ]
  const [uyu, usd] = referenceStats(lines)
  assert.deepEqual(uyu, {
    unit: 'UNIDAD',
    currency: 'UYU',
    n: 4,
    median: 250,
    min: 100,
    max: 400,
    last: { date: '2026-06-01T00:00:00.000Z', price: 300 },
  })
  assert.equal(usd.currency, 'USD')
  assert.equal(usd.n, 1)
  assert.equal(usd.median, 999)
  assert.deepEqual(referenceStats([]), [])
})

test('stats never mix units', () => {
  const stats = referenceStats([line({ unit: 'KG', unitPriceNoTax: 10 }), line({ unit: 'Kilos', unitPriceNoTax: 20 }), line({ unit: 'UNIDAD', unitPriceNoTax: 1 })])
  assert.deepEqual(
    stats.map((s) => [s.unit, s.n, s.median]),
    [
      ['KG', 2, 15],
      ['UNIDAD', 1, 1],
    ]
  )
})

test('display helpers', () => {
  assert.equal(displayCharacteristicValue('18000 BTU / H'), '18.000 BTU/h')
  assert.equal(displayCharacteristicValue('20 KG'), '20 KG')
  assert.equal(displayCharacteristicValue('60 X 60 CM X CM'), '60 X 60 CM X CM')
  assert.equal(displayCharacteristicValue('NOGAL'), 'NOGAL')
  assert.equal(characteristicsLabel({ Color: 'BLANCO', Potencia: '18000 BTU / H' }), 'Potencia 18.000 BTU/h · Color: blanco')
  assert.equal(characteristicsLabel(undefined), '')
  // jsonb returns keys sorted: measured values still come first.
  assert.equal(characteristicsLabel({ Tipo: 'SPLIT', Potencia: '18000 BTU / H' }), 'Potencia 18.000 BTU/h · Tipo: split')
})

test('end to end on the BICLIMA fixture: 9000 vs 12000 BTU are told apart', () => {
  const html = readFileSync(join(__dirname, '../../scraper/__tests__/fixtures/award-1383180.html'), 'utf8')
  const lines: MarketLine[] = parseAwardLines(html).map((l) => ({
    ...l,
    awardId: '1383180',
    url: 'https://x',
    date: '2026-11-18T00:00:00.000Z',
    organismo: 'ASSE',
  }))
  const twelve: TenderItem = { ...item, articleCode: '4472', characteristics: { Potencia: '12000 BTU / H' } }
  const g = groupAwardLines(twelve, lines)
  assert.deepEqual(g.exact.map((l) => l.unitPriceNoTax), [10300])
  assert.deepEqual(g.sameArticle.map((l) => l.unitPriceNoTax), [9500])
  assert.equal(referenceStats(g.exact)[0].median, 10300)
})
