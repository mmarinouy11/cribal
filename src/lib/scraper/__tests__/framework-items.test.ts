// Run with: npm test (ts-node + Node's built-in test runner).

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { extractCharacteristics, iconCellValue, parseTenderDetail } from '../arce-parser'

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

test('icon-only cells: explicit text attributes are read; unknown icons stay empty', () => {
  assert.equal(iconCellValue('<i class="fa fa-check" title="Si"></i>'), 'Si')
  assert.equal(iconCellValue('<img src="no.png" alt="No">'), 'No')
  assert.equal(iconCellValue('<span aria-label="Sí" class="x"></span>'), 'Sí')
  // No text attribute and no known class: not guessed.
  assert.equal(iconCellValue('<i class="fa fa-check"></i>'), null)
})
