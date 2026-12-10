// Run with: npm test (ts-node + Node's built-in test runner).

import assert from 'node:assert/strict'
import test from 'node:test'
import { completionMarkers, splitMarkers } from '../markers'

const TEXT = `PROPUESTA ECONÓMICA:
Entrega en [COMPLETAR: plazo de entrega] desde la orden de compra.
Garantía: [COMPLETAR: garantía ofrecida]. Pago: [completar: forma de pago].
Reiteramos el [COMPLETAR: plazo de entrega].`

test('the markers of a text, once each, in order', () => {
  assert.deepEqual(completionMarkers(TEXT), ['plazo de entrega', 'garantía ofrecida', 'forma de pago'])
  assert.deepEqual(completionMarkers('Sin datos pendientes. [Nota] y [COMPLETAR plazo] no son marcadores.'), [])
})

test('a line split into text and markers, for the yellow highlight in Word', () => {
  assert.deepEqual(splitMarkers('Entrega en [COMPLETAR: plazo de entrega] desde la orden.'), [
    { text: 'Entrega en ', marker: false },
    { text: '[COMPLETAR: plazo de entrega]', marker: true },
    { text: ' desde la orden.', marker: false },
  ])
  assert.deepEqual(splitMarkers('[COMPLETAR: garantía]'), [{ text: '[COMPLETAR: garantía]', marker: true }])
  assert.deepEqual(splitMarkers('Sin marcadores.'), [{ text: 'Sin marcadores.', marker: false }])
})
