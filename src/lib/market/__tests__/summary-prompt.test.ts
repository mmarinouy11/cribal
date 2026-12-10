// Run with: npm test (ts-node + Node's built-in test runner).

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import type { MarketLine } from '../award-matching'
import type { ItemMarket } from '../analysis-doc'
import { buildMarketSummaryPrompt, SUMMARY_FORMAT, SUMMARY_RULES } from '../summary-prompt'

const block: MarketLine[] = JSON.parse(readFileSync(join(__dirname, 'fixtures', '7044-18000-btu.json'), 'utf8'))

// As stored before the outlier rule: no `outliers`, reference over every price.
const item: ItemMarket = {
  item: {
    itemNumber: 1,
    name: 'EQUIPO DE AIRE ACONDICIONADO SPLIT',
    articleCode: '4472',
    quantity: '7,00 UNIDAD',
    unit: 'UNIDAD',
    characteristics: { Potencia: '18000 BTU / H' },
  },
  exact: block,
  sameArticle: [],
  excluded: [],
  reference: null,
  sameArticleReference: null,
}

const base = { title: 'CD 7044/2026 Aires acondicionados', organismo: 'MTOP', items: [item], competitors: [] }

test('7044 / 18.000 BTU: stats without outliers, the count of excluded prices, labelled variations', () => {
  const prompt = buildMarketSummaryPrompt({ ...base, conditions: null })

  assert.match(prompt, /Ítem 1: EQUIPO DE AIRE ACONDICIONADO SPLIT \(Potencia 18\.000 BTU\/h\) — cantidad 7,00 UNIDAD/)
  assert.ok(
    prompt.includes(
      'Referencia (mismas características, sin atípicos): mediana UYU 19.605,90 por UNIDAD, última UYU 21.303,27 (09/12/2026), rango UYU 17.614,75 – UYU 22.688,53, 6 precios'
    )
  )
  assert.ok(prompt.includes('Precios atípicos excluidos de la referencia: 2'))

  // The atypical awards are not listed as references at all.
  assert.ok(!prompt.includes('83.579,42'))
  assert.ok(!prompt.includes('5.500,00'))
  assert.ok(!prompt.includes('ver oferta formal escrita'))

  // 1393362 (MTOP, with installation) is NOT atypical: it reaches the prompt, its
  // variation labelled as what the awardee offered in THAT reference purchase.
  assert.ok(
    prompt.includes(
      '· Compra 1393362 (MTOP, 09/12/2026): UYU 21.303,27 por UNIDAD — lo que ofreció el adjudicatario en esa compra de referencia: "Incluye desinstalación de equipo existente e instalación del nuevo"'
    )
  )
  const refs = prompt.split('\n').filter((l) => l.trim().startsWith('· Compra'))
  assert.equal(refs.length, 6)
  // The installation appears only on that reference line, never as a fact about this call.
  const mentions = prompt.split('\n').filter((l) => l.includes('desinstalación'))
  assert.deepEqual(mentions, [refs[0]])
})

test('the rules forbid attributing reference variations to the pliego and speculating', () => {
  const prompt = buildMarketSummaryPrompt({ ...base, conditions: null })
  assert.ok(prompt.includes(SUMMARY_RULES))
  assert.match(prompt, /describen ESAS compras pasadas, nunca el pliego de este llamado/)
  assert.match(prompt, /No especules sobre por qué un oferente ganó o perdió, ni inventes causas de la dispersión/)
  assert.match(prompt, /característica de ESA referencia, no de este llamado/)
  // Without a pliego analysis, the model is told not to assert what the pliego includes.
  assert.match(prompt, /No hay análisis del pliego de este llamado\. No afirmes qué incluye o exige el pliego\./)
})

test('with a pliego analysis, it is passed as the only source about this call', () => {
  const prompt = buildMarketSummaryPrompt({
    ...base,
    conditions: {
      experienciaMinima: null,
      certificaciones: [],
      garantias: 'Garantía mínima de 12 meses',
      documentacionRequerida: [],
      restricciones: [],
      plazoEjecucion: '30 días',
      criterioEvaluacion: 'Menor precio',
      resumenGeneral: 'Suministro de 7 equipos split de 18.000 BTU, sin instalación.',
    },
  })
  assert.ok(prompt.includes('Resumen: Suministro de 7 equipos split de 18.000 BTU, sin instalación.'))
  assert.ok(prompt.includes('Garantías: Garantía mínima de 12 meses'))
  assert.ok(prompt.includes('Criterio de evaluación: Menor precio'))
  assert.ok(!prompt.includes('No hay análisis del pliego'))
})

test('the prompt asks for valid GFM markdown that does not start with a "#" title', () => {
  const prompt = buildMarketSummaryPrompt({ ...base, conditions: null })
  assert.ok(prompt.includes(SUMMARY_FORMAT))
  assert.match(prompt, /markdown GFM válido/)
  assert.match(prompt, /NO empieces con un título "#" ni "##"/)
  assert.match(prompt, /fila separadora "\|---\|---\|"/)
})
