// Run with: npm test (ts-node + Node's built-in test runner).

import assert from 'node:assert/strict'
import test from 'node:test'
import { hasGenericTrigger, isInstructionOnly, isUsefulTenderText } from '../generic-text'

test('isInstructionOnly: texts that only tell the bidder what to do', () => {
  for (const text of [
    'SE ADJUNTA IMAGEN DE REFERNCIA MEDIDAS 30CM X 40 CM ADJUNTAR',
    'Ver adjunto',
    'se adjunta imagen',
    'Cotizar según pliego',
    'Medidas 30x40 ver imagen de referencia',
  ]) {
    assert.equal(isInstructionOnly(text), true, text)
    assert.equal(isUsefulTenderText(text), false, text)
  }
})

test('isUsefulTenderText: real objects, longer than 15 characters', () => {
  assert.equal(isUsefulTenderText('Pelotas de goma y juguetes para niños'), true)
  assert.equal(isUsefulTenderText('Adquisición de Artículos Deportivos'), true)
  assert.equal(isUsefulTenderText('Pelotas'), false)
})

test('hasGenericTrigger: attachment and umbrella phrases', () => {
  assert.equal(hasGenericTrigger('Artículos varios de oficina'), true)
  assert.equal(hasGenericTrigger('Servicio de limpieza integral'), false)
})
