// Run with: npm test (ts-node + Node's built-in test runner).
//
// Every value below is real: Convenio Marco 7/2026 UACM - ARCE ("Adquisición
// de Electrodomésticos") and CD 7044/2026.

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import type { TenderItem } from '@/lib/scraper/arce-parser'
import { characteristicsLabel } from '../award-matching'
import { characteristicsText } from '../format'
import { conditionText, itemConditions, normalizeCharacteristics, parseConstraint, type Constraint } from '../constraints'

const items: TenderItem[] = JSON.parse(readFileSync(join(__dirname, 'fixtures', 'cm-7-2026-items.json'), 'utf8'))

const c = (kind: Constraint['kind'], extra: Partial<Constraint>, raw: string): Constraint => ({ kind, raw, unit: null, ...extra })

test('parseConstraint: every example of the Convenio Marco 7/2026', () => {
  const cases: [string, Constraint][] = [
    // Ítem 1 ANAFE A GAS
    ['Sin restricciones CM', c('ANY', { unit: 'CM' }, 'Sin restricciones CM')],
    ['Si', c('EQ', { text: 'Si' }, 'Si')],
    ['', c('EMPTY', {}, '')],
    ['Mayor o igual a 12 MES', c('GTE', { value: 12, unit: 'MES' }, 'Mayor o igual a 12 MES')],
    ['Sin restricciones', c('ANY', {}, 'Sin restricciones')],
    ['Menor o igual a 2', c('LTE', { value: 2 }, 'Menor o igual a 2')],
    // Ítem 4 ASPIRADORA
    ['Rango de 20 a 32 L', c('RANGE', { min: 20, max: 32, unit: 'L' }, 'Rango de 20 a 32 L')],
    ['Mayor o igual a 18000 PASCAL', c('GTE', { value: 18000, unit: 'PA' }, 'Mayor o igual a 18000 PASCAL')],
    ['Mayor o igual a 1200 W', c('GTE', { value: 1200, unit: 'W' }, 'Mayor o igual a 1200 W')],
    ['No', c('EQ', { text: 'No' }, 'No')],
    ['POLVO Y LIQUIDOS', c('EQ', { text: 'POLVO Y LIQUIDOS' }, 'POLVO Y LIQUIDOS')],
    // Ítem 23 ESTUFA ELECTRICA
    ['Rango de 400 a 900 W', c('RANGE', { min: 400, max: 900, unit: 'W' }, 'Rango de 400 a 900 W')],
    [
      'Valores posibles: CUARZO, HALOGENA',
      c('ONE_OF', { options: ['CUARZO', 'HALOGENA'] }, 'Valores posibles: CUARZO, HALOGENA'),
    ],
    // Ítem 63 PROCESADORA, 78 TERMOTANQUE, 59 JARRA ELECTRICA
    ['Menor a 1200 ML', c('LT', { value: 1200, unit: 'ML' }, 'Menor a 1200 ML')],
    ['Mayor o igual a 8 AÑO', c('GTE', { value: 8, unit: 'AÑO' }, 'Mayor o igual a 8 AÑO')],
    ['Mayor o igual a 3 MES', c('GTE', { value: 3, unit: 'MES' }, 'Mayor o igual a 3 MES')],
    // CD 7044/2026: an exact value
    ['18000 BTU / H', c('EQ', { value: 18000, unit: 'BTU/H' }, '18000 BTU / H')],
  ]
  for (const [raw, expected] of cases) assert.deepEqual(parseConstraint(raw), expected, raw)
})

test('parseConstraint: decimal comma, GT, thousands and dimensions', () => {
  assert.deepEqual(parseConstraint('Rango de 0,5 a 1,75 KG'), c('RANGE', { min: 0.5, max: 1.75, unit: 'KG' }, 'Rango de 0,5 a 1,75 KG'))
  assert.deepEqual(parseConstraint('Mayor a 1.500 W'), c('GT', { value: 1500, unit: 'W' }, 'Mayor a 1.500 W'))
  assert.equal(parseConstraint('60 X 60 CM X CM').kind, 'EQ')
  assert.equal(parseConstraint('60 X 60 CM X CM').text, '60 X 60 CM X CM')
  assert.equal(parseConstraint(null).kind, 'EMPTY')
})

test('readable conditions: "Potencia ≥ 1.200 W · Capacidad del deposito 20–32 L · Tipo: polvo y liquidos"', () => {
  const aspiradora = items.find((i) => i.itemNumber === 4)
  assert.deepEqual(itemConditions(aspiradora?.characteristics).shown, [
    'Capacidad del deposito 20–32 L',
    'Poder de succion ≥ 18.000 PA',
    'Potencia ≥ 1.200 W',
    'Inalambrica: no',
    'Tipo: polvo y liquidos',
  ])
  assert.equal(conditionText('Tipo (*)', parseConstraint('Valores posibles: CUARZO, HALOGENA')), 'Tipo: cuarzo o halogena')
  assert.equal(conditionText('Capacidad bowl (*)', parseConstraint('Menor a 1200 ML')), 'Capacidad bowl < 1.200 ML')
  assert.equal(conditionText('Numero de hornallas (*)', parseConstraint('Menor o igual a 2')), 'Numero de hornallas ≤ 2')
  assert.equal(conditionText('A supergas (*)', parseConstraint('Si')), 'A supergas: sí')
})

test('ANY and EMPTY are hidden by default (Marca "Sin restricciones" never shown)', () => {
  const anafe = items.find((i) => i.itemNumber === 1)
  const { shown, hidden } = itemConditions(anafe?.characteristics)
  assert.deepEqual(shown, ['Garantia ≥ 12 MES', 'Numero de hornallas ≤ 2', 'A supergas: sí'])
  assert.deepEqual(hidden.sort(), [
    'Ancho: sin restricciones',
    'Empotrable',
    'Encendido electronico',
    'Kit para gas natural',
    'Marca: sin restricciones',
  ])
  assert.equal(characteristicsLabel(anafe?.characteristics), 'Garantia ≥ 12 MES · Numero de hornallas ≤ 2 · A supergas: sí')
})

test('labels lose " (*)"; the 7044 exact values read as before', () => {
  assert.deepEqual(normalizeCharacteristics({ 'Potencia (*)': '1200 W', 'Garantia (*) ': '' }), { Potencia: '1200 W', Garantia: '' })
  assert.equal(characteristicsLabel({ Potencia: '18000 BTU / H' }), 'Potencia 18.000 BTU/h')
  assert.equal(characteristicsText({ 'Potencia (*)': 'Mayor o igual a 1200 W', 'Empotrable (*)': '' }), 'Potencia: Mayor o igual a 1200 W')
})
