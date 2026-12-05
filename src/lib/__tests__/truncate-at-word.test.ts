// Run with: npm test (ts-node + Node's built-in test runner).

import assert from 'node:assert/strict'
import test from 'node:test'
import { truncateAtWord } from '../format'

test('category labels end at a word boundary with "…"', () => {
  const full = 'Comercialización y distribución de electrodomésticos'
  assert.equal(truncateAtWord(full, 32), 'Comercialización y distribución…')
  // Rows stored cut mid-word (before the fix) also read cleanly.
  assert.equal(truncateAtWord('Comercialización y distribución de elect', 32), 'Comercialización y distribución…')
  assert.equal(truncateAtWord('Aire acondicionado', 32), 'Aire acondicionado')
  assert.equal(truncateAtWord('Limpieza, mantenimiento y jardinería de edificios', 26), 'Limpieza, mantenimiento y…')
  assert.equal(truncateAtWord('Supercalifragilisticoespialidoso', 10), 'Supercalif…')
  assert.equal(truncateAtWord('Exactamente treinta y dos letras', 32), 'Exactamente treinta y dos letras')
})
