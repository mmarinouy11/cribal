// Run with: npm test (ts-node + Node's built-in test runner).

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import type { TenderItem } from '@/lib/scraper/arce-parser'
import { groupAwardLines, type MarketLine } from '../award-matching'
import { matchSummaryText, matchTooltip } from '../match-text'

const fixture = <T,>(name: string): T => JSON.parse(readFileSync(join(__dirname, 'fixtures', name), 'utf8')) as T
const item5 = fixture<TenderItem[]>('cm-7-2026-more-items.json')[0]
const awards = fixture<{ aspiradora: MarketLine[] }>('cm-7-2026-awards.json').aspiradora

test('a line that reports nothing: "No informa las condiciones del pliego" (not "coincide en 0 de 7")', () => {
  const cinamon = groupAwardLines(item5, [awards[2]]).exact[0]
  assert.equal(matchSummaryText(cinamon.match), 'No informa las condiciones del pliego')
  assert.match(matchTooltip(cinamon.match) ?? '', /^Potencia ≥ 1\.200 W — sin dato$/m)
})

test('with data: "Cumple N de M condiciones verificables · K según lo ofrecido", detail in the tooltip', () => {
  const ingcoMeets = { ...awards[0], variation: 'INGCO 12 L, 1300 W, para agua y polvo, garantía 1 año' }
  const line = groupAwardLines(item5, [ingcoMeets]).exact[0]
  assert.equal(matchSummaryText(line.match), 'Cumple 3 de 3 condiciones verificables · 3 según lo ofrecido')
  assert.equal(
    matchTooltip(line.match),
    [
      'Potencia ≥ 1.200 W — cumple (1.300 W, según lo ofrecido)',
      'Poder de succion ≥ 9.000 PA — sin dato',
      'Capacidad del deposito 3–19 L — cumple (12 L, según lo ofrecido)',
      'Tipo: polvo y liquidos — sin dato',
      'Inalambrica: no — sin dato',
      'Tipo de filtro: filtro lavable — sin dato',
      'Garantia ≥ 12 MES — cumple (1 AÑO, según lo ofrecido)',
    ].join('\n')
  )
  // Reported (not inferred) values only: no "según lo ofrecido".
  const reported = groupAwardLines(item5, [{ ...awards[2], characteristics: { Potencia: '1500 W' } }]).exact[0]
  assert.equal(matchSummaryText(reported.match), 'Cumple 1 de 1 condición verificable')
})

test('a failing line shows "no cumple" in the tooltip; items without conditions show nothing', () => {
  const ingco = groupAwardLines(item5, [awards[0]]).sameArticle[0]
  assert.match(matchTooltip(ingco.match) ?? '', /Potencia ≥ 1\.200 W — no cumple \(1\.000 W, según lo ofrecido\)/)
  assert.equal(matchSummaryText({ met: 0, total: 0, failures: [] }), null)
})
