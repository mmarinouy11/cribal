// Run with: npm test (ts-node + Node's built-in test runner).

import assert from 'node:assert/strict'
import test from 'node:test'
import { SUMMARY_DISPLAY_MAX_CHARS, truncateSummary } from '../format'

const LONG_ONE_SENTENCE =
  'El llamado busca el desarrollo de un sistema integral de beneficios que está alineado directamente con el core de negocio de la empresa, ' +
  'que ya implementó plataformas similares para organismos públicos y cuenta con equipos de análisis, desarrollo, testing y soporte con experiencia ' +
  'comprobable en proyectos de esta escala y complejidad técnica'

test('truncateSummary: up to 300 characters the summary is shown whole', () => {
  const text = 'El llamado está alineado directamente con el core de negocio de la empresa, que ya implementó sistemas similares para organismos públicos.'
  assert.ok(text.length > 120 && text.length <= SUMMARY_DISPLAY_MAX_CHARS)
  assert.equal(truncateSummary(text), text)
})

test('truncateSummary: longer, cut at the last sentence end before the limit', () => {
  const text = `Muy buen encaje con la empresa. ${LONG_ONE_SENTENCE}.`
  assert.equal(truncateSummary(text), 'Muy buen encaje con la empresa. …')
})

test('truncateSummary: without a sentence end, cut at the last whole word with "…"', () => {
  const out = truncateSummary(LONG_ONE_SENTENCE)
  assert.ok(out.length <= SUMMARY_DISPLAY_MAX_CHARS + 1)
  assert.ok(out.endsWith('…'))
  const kept = out.slice(0, -1)
  assert.ok(LONG_ONE_SENTENCE.startsWith(kept))
  // The next character in the original is a space: no word was cut in half.
  assert.equal(LONG_ONE_SENTENCE[kept.length], ' ')
})

test('truncateSummary: a decimal point is not a sentence end; whitespace is collapsed', () => {
  const text = `Monto estimado 1.5 millones ${'palabra '.repeat(60)}`
  assert.ok(!truncateSummary(text).startsWith('Monto estimado 1. '))
  assert.equal(truncateSummary('  Corto\n  y claro.  '), 'Corto y claro.')
})
