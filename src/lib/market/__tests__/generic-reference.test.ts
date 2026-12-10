// Run with: npm test (ts-node + Node's built-in test runner).
//
// Convenio Marco 7/2026: ESTUFA ELECTRICA items 23 (400–900 W, real), 24
// (901–1.700 W, assumed) and 25 (1.701–2.200 W, real) share the same three
// awards, none of which reports the power.

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import type { TenderItem } from '@/lib/scraper/arce-parser'
import { refineItemMarket, type ItemMarket } from '../analysis-doc'
import type { MarketLine } from '../award-matching'
import { genericReferences, genericReferenceText } from '../generic-reference'
import { buildMarketSummaryPrompt } from '../summary-prompt'

const fixture = <T,>(name: string): T => JSON.parse(readFileSync(join(__dirname, 'fixtures', name), 'utf8')) as T
const items = [...fixture<TenderItem[]>('cm-7-2026-items.json'), ...fixture<TenderItem[]>('cm-7-2026-more-items.json')]
const awards = fixture<{ aspiradora: MarketLine[]; estufa: MarketLine[] }>('cm-7-2026-awards.json')
const item = (n: number) => items.find((i) => i.itemNumber === n) as TenderItem

/** An item block as the analysis stores it, regrouped as when reading. */
const market = (n: number, lines: MarketLine[]): ItemMarket =>
  refineItemMarket({ item: item(n), exact: lines, sameArticle: [], excluded: [], reference: null, sameArticleReference: null })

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
