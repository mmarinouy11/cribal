// Run with: npm test (ts-node + Node's built-in test runner).

import assert from 'node:assert/strict'
import test from 'node:test'
import { compileTerms, findTerm, matchesTerm, matchTokens } from '../keyword-match'

test('normalization: lowercase, no accents, punctuation → space', () => {
  assert.deepEqual(matchTokens('Desarrollo de Software (SIB) - Versión 2.0'), ['desarrollo', 'de', 'software', 'sib', 'version', '2', '0'])
})

test('"pan" is a whole word: not Pando, PANEL, panceta, Panamá; yes "pan y leche", "PANES"', () => {
  for (const text of ['Centro Auxiliar de Pando', 'PANEL DE GENES', 'panceta ahumada', 'Embajada en Panamá']) {
    assert.equal(matchesTerm('pan', text), false, text)
  }
  assert.equal(matchesTerm('pan', 'Suministro de pan y leche'), true)
  assert.equal(matchesTerm('pan', 'PANES PARA COMEDOR'), true)
})

test('phrases allow only stopwords between their terms', () => {
  assert.equal(matchesTerm('desarrollo software', 'Desarrollo de software'), true)
  assert.equal(matchesTerm('servicio alimentación', 'Servicio de alimentación para el hogar'), true)
  assert.equal(matchesTerm('servicio de alimentación', 'servicio alimentacion'), true)
  // A non-stopword in between breaks the phrase.
  assert.equal(matchesTerm('desarrollo software', 'Desarrollo urbano y software'), false)
  // Order matters.
  assert.equal(matchesTerm('desarrollo software', 'software de desarrollo'), false)
})

test('exclusions use the same function: "construcción" does not hit "reconstrucción"', () => {
  assert.equal(matchesTerm('construcción', 'Reconstrucción de muro perimetral'), false)
  assert.equal(matchesTerm('construcción', 'Construcción de muro perimetral'), true)
})

test('simple plurals both ways', () => {
  assert.equal(matchesTerm('facturas', 'Impresión de factura electrónica'), true)
  assert.equal(matchesTerm('factura', 'facturas'), true)
  assert.equal(matchesTerm('etiquetas autoadhesivas', 'ETIQUETA AUTOADHESIVA DE VINILO'), true)
  assert.equal(matchesTerm('aires acondicionados', 'aire acondicionado'), true)
})

test('a term of only stopwords never matches; findTerm returns the first hit', () => {
  assert.deepEqual(compileTerms(['de la', '  ']), [])
  const terms = compileTerms(['pan', 'desarrollo software'])
  assert.equal(findTerm(terms, 'ANTEL: desarrollo de software')?.term, 'desarrollo software')
  assert.equal(findTerm(terms, 'Panel solar'), null)
})
