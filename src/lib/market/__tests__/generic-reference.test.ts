// Run with: npm test (ts-node + Node's built-in test runner).
//
// Convenio Marco 7/2026, ESTUFA ELECTRICA (cód. 442), real data: items 23–25
// (400–900 / 901–1.700 / 1.701–2.200 W, cuarzo o halógena) and 26–27 (750–1.250
// / 2.000–2.500 W, convector o vitroconvector); the three real awards of the
// block (VARELA HNOS., SANQUILCO, AGROURBANO) never report the power.

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import type { TenderItem } from '@/lib/scraper/arce-parser'
import { refineItemMarket, type ItemMarket } from '../analysis-doc'
import type { MarketLine } from '../award-matching'
import { genericReferences, genericReferenceText } from '../generic-reference'
import { buildMarketSummaryPrompt } from '../summary-prompt'

const fixture = <T>(name: string): T => JSON.parse(readFileSync(join(__dirname, 'fixtures', name), 'utf8')) as T
const items = [...fixture<TenderItem[]>('cm-7-2026-items.json'), ...fixture<TenderItem[]>('cm-7-2026-more-items.json')]
const awards = fixture<{ aspiradora: MarketLine[]; estufa: MarketLine[] }>('cm-7-2026-awards.json')
const item = (n: number) => items.find((i) => i.itemNumber === n) as TenderItem

/** An item block as the analysis stores it, regrouped as when reading. */
const market = (n: number, lines: MarketLine[]): ItemMarket =>
  refineItemMarket({
    item: item(n),
    exact: lines,
    sameArticle: [],
    excluded: [],
    reference: null,
    sameArticleReference: null,
  })

test('items 23, 24 and 25: the same awards, power not informed → a generic reference on each', () => {
  const markets = [23, 24, 25].map((n) => market(n, awards.estufa))
  assert.ok(markets.every((m) => m.reference?.median === 1957 && m.reference.n === 3)) // the same reference
  const generic = genericReferences(markets)
  assert.deepEqual([...generic.keys()], [23, 24, 25])
  assert.deepEqual(generic.get(23), { labels: ['Potencia'], items: [23, 24, 25] })
  assert.equal(
    genericReferenceText(generic.get(25) ?? { labels: [], items: [] }),
    'Referencia genérica: las adjudicaciones no informan Potencia; la misma referencia aplica a los ítems 23, 24 y 25.'
  )
})

test('no generic mark when an award informs the differing condition, or when the sets differ', () => {
  // One award reports 1.800 W: item 25 keeps it (informed → item-specific), while 23 (400–900 W)
  // and 24 (901–1.700 W) drop it and still share the two other awards, power not informed.
  const informed = awards.estufa.map((l, i) => (i === 0 ? { ...l, characteristics: { Potencia: '1800 W' } } : l))
  const markets = [23, 24, 25].map((n) => market(n, informed))
  const generic = genericReferences(markets)
  assert.equal(generic.has(25), false)
  assert.deepEqual(generic.get(23), { labels: ['Potencia'], items: [23, 24] })
  // A single item, or items of another article, never get the mark.
  assert.equal(genericReferences([market(23, awards.estufa)]).size, 0)
  assert.equal(genericReferences([market(23, awards.estufa), market(5, awards.aspiradora)]).size, 0)
})

test('the AI analysis is told the reference is generic', () => {
  const prompt = buildMarketSummaryPrompt({
    title: 'Convenio Marco 7/2026',
    organismo: 'UACM - ARCE',
    items: [23, 25].map((n) => market(n, awards.estufa)),
    competitors: [],
    conditions: null,
  })
  assert.ok(
    prompt.includes(
      '  ATENCIÓN — Referencia genérica: las adjudicaciones no informan Potencia; la misma referencia aplica a los ítems 23 y 25. No recomiendes precios distintos para esos ítems sobre esta misma base sin aclararlo.'
    )
  )
  assert.match(prompt, /Si un ítem dice "Referencia genérica"/)
})

test('real block, items 23–27: 23–25 share the three awards; 26–27 keep only Sanquilco', () => {
  const markets = [23, 24, 25, 26, 27].map((n) => market(n, awards.estufa))
  const byItem = new Map(markets.map((m) => [m.item.itemNumber, m]))
  // 23, 24, 25: "Tipo: halogena" meets cuarzo o halogena; Sanquilco informs nothing → all three comparable.
  for (const n of [23, 24, 25]) {
    const m = byItem.get(n) as ItemMarket
    assert.deepEqual(m.exact.map((l) => l.supplier.name).sort(), [
      'AGROURBANO SRL',
      'SANQUILCO SOCIEDAD ANONIMA',
      'VARELA HNOS. SOCIEDAD ANONIMA',
    ])
    assert.deepEqual([m.reference?.median, m.reference?.n], [1957, 3])
  }
  // 26, 27: Varela and Agrourbano are halógenas, not convectors.
  for (const n of [26, 27]) {
    const m = byItem.get(n) as ItemMarket
    assert.deepEqual(
      m.exact.map((l) => l.supplier.name),
      ['SANQUILCO SOCIEDAD ANONIMA']
    )
    assert.deepEqual(
      m.sameArticle.map((l) => [l.supplier.name, l.match?.failures]),
      [
        ['VARELA HNOS. SOCIEDAD ANONIMA', ['Tipo: halogena no cumple Convector o Vitroconvector']],
        ['AGROURBANO SRL', ['Tipo: halogena no cumple Convector o Vitroconvector']],
      ]
    )
    assert.deepEqual([m.reference?.median, m.reference?.n], [1957, 1])
  }
  // Generic references: by Potencia, 23–25 together and 26–27 together.
  const generic = genericReferences(markets)
  for (const n of [23, 24, 25]) assert.deepEqual(generic.get(n), { labels: ['Potencia'], items: [23, 24, 25] })
  for (const n of [26, 27]) assert.deepEqual(generic.get(n), { labels: ['Potencia'], items: [26, 27] })
  assert.equal(
    genericReferenceText(generic.get(26) ?? { labels: [], items: [] }),
    'Referencia genérica: las adjudicaciones no informan Potencia; la misma referencia aplica a los ítems 26 y 27.'
  )
})

test('"Halógena" (accent, capital) in the offered text matches the option "HALOGENA"', () => {
  // Agrourbano without its "Tipo" characteristic: the offered text alone names the option.
  const onlyText = awards.estufa.map((l) => (l.supplier.name === 'AGROURBANO SRL' ? { ...l, characteristics: {} } : l))
  const m23 = market(23, onlyText)
  const agrourbano = m23.exact.find((l) => l.supplier.name === 'AGROURBANO SRL')
  assert.deepEqual(
    agrourbano?.match?.checks?.find((c) => c.label === 'Tipo'),
    {
      label: 'Tipo',
      condition: 'cuarzo o halogena',
      status: 'met',
      value: 'halogena',
      inferred: true,
    }
  )
  // For a convector item the same text says nothing (an option not named is no data, never a failure).
  const m26 = market(26, onlyText)
  assert.ok(m26.exact.some((l) => l.supplier.name === 'AGROURBANO SRL'))
  // The characteristic itself, with accent and capital, matches too.
  const accented = awards.estufa.map((l) =>
    l.supplier.name === 'VARELA HNOS. SOCIEDAD ANONIMA' ? { ...l, characteristics: { Tipo: 'Halógena' } } : l
  )
  assert.ok(market(23, accented).exact.some((l) => l.supplier.name === 'VARELA HNOS. SOCIEDAD ANONIMA'))
})
