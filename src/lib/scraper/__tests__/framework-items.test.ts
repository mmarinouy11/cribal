// Run with: npm test (ts-node + Node's built-in test runner).

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { extractCharacteristics, parseTenderDetail } from '../arce-parser'
import {
  itemConditions,
  matchAwardCharacteristics,
  matchingConditions,
  parseConstraint,
  type LineMatch,
} from '@/lib/market/constraints'

/** The match summary (met / total / failures), without the per-condition detail. */
const core = (m: LineMatch | undefined) => m && { met: m.met, total: m.total, failures: m.failures }

const html = readFileSync(join(__dirname, 'fixtures', 'tender-cm-7-2026-items.html'), 'utf8')

test('convenio marco items: no quantity, currency from "Moneda:", labels without " (*)", mandatory once', () => {
  const { items } = parseTenderDetail(html)
  assert.deepEqual(
    items.map((i) => [i.itemNumber, i.name, i.articleCode, i.quantity, i.currency, i.characteristicsMandatory]),
    [
      [1, 'ANAFE A GAS', '26601', null, 'UYU', true],
      [4, 'ASPIRADORA', '4477', null, 'UYU', true],
      [23, 'ESTUFA ELECTRICA', '442', null, 'UYU', true],
    ]
  )
  assert.deepEqual(items[0].characteristics, {
    Ancho: 'Sin restricciones CM',
    'A supergas': 'Si',
    // Empty in the page: kept as conditions without a value (EMPTY), never dropped nor guessed.
    Empotrable: '',
    'Encendido electronico': '',
    Garantia: 'Mayor o igual a 12 MES',
    'Kit para gas natural': '',
    Marca: 'Sin restricciones',
    'Numero de hornallas': 'Menor o igual a 2',
  })
  assert.deepEqual(items[2].characteristics, {
    Potencia: 'Rango de 400 a 900 W',
    Tipo: 'Valores posibles: CUARZO, HALOGENA',
  })
})

test('a regular tender keeps its characteristics and is not flagged mandatory', () => {
  const regular = readFileSync(join(__dirname, 'fixtures', 'tender-1389707-llamado.html'), 'utf8')
  const { items } = parseTenderDetail(regular)
  assert.deepEqual(items[0].characteristics, { Potencia: '18000 BTU / H' })
  assert.equal(items[0].characteristicsMandatory, undefined)
})

test('award lines (default) still skip characteristics without a value', () => {
  assert.deepEqual(extractCharacteristics(html.slice(0, html.indexOf('Ítem Nº&nbsp;4'))), {
    Ancho: 'Sin restricciones CM',
    'A supergas': 'Si',
    Garantia: 'Mayor o igual a 12 MES',
    Marca: 'Sin restricciones',
    'Numero de hornallas': 'Menor o igual a 2',
  })
})

// Real rows of Convenio Marco 7/2026, ítem 1 (HTML as published, untouched).
const REAL_ROWS = `<table class="table features-table"><tbody>
<tr><td class="col-md-3">Empotrable (*)</td><td class="col-md-9"><strong> </strong></td></tr>
<tr><td class="col-md-3">Encendido electronico (*)</td><td class="col-md-9"><strong> </strong></td></tr>
<tr><td class="col-md-3">A supergas (*)</td><td class="col-md-9"><strong>Si </strong></td></tr>
<tr><td class="col-md-3">Ancho (*)</td><td class="col-md-9"><strong>Sin restricciones CM</strong></td></tr>
</tbody></table>`

test('real rows: an empty <strong> </strong> is EMPTY (no restriction); values are trimmed', () => {
  const chars = extractCharacteristics(REAL_ROWS, { keepEmpty: true })
  assert.deepEqual(chars, {
    Empotrable: '',
    'Encendido electronico': '',
    'A supergas': 'Si',
    Ancho: 'Sin restricciones CM',
  })
  assert.equal(parseConstraint(chars.Empotrable).kind, 'EMPTY')
  assert.equal(parseConstraint(chars['A supergas']).kind, 'EQ')
  // EMPTY and ANY are hidden by default…
  assert.deepEqual(itemConditions(chars).shown, ['A supergas: sí'])
  assert.deepEqual(itemConditions(chars).hidden.sort(), ['Ancho: sin restricciones', 'Empotrable', 'Encendido electronico'])
  // …and never filter in the market matching: any value of Empotrable / Ancho is fine.
  const conditions = matchingConditions(chars)
  assert.deepEqual(conditions.map((c) => c.label), ['A supergas'])
  assert.deepEqual(core(matchAwardCharacteristics(conditions, { Empotrable: 'Si', Ancho: '60 CM', 'A supergas': 'SI' })), {
    met: 1,
    total: 1,
    failures: [],
  })
  assert.deepEqual(core(matchAwardCharacteristics(conditions, { Empotrable: 'No', 'Encendido electronico': 'No' })), {
    met: 0,
    total: 1,
    failures: [],
  })
})
