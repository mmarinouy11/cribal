// Run with: npm test (ts-node + Node's built-in test runner).

import assert from 'node:assert/strict'
import test from 'node:test'
import { repairCutText, truncateAtWord } from '../format'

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

test('truncateAtWord: no hanging punctuation, "…" only when it cut; repairCutText for stored mid-word cuts', () => {
  assert.equal(truncateAtWord('Adquisición de equipos, (incluye instalación)', 26), 'Adquisición de equipos…')
  assert.equal(truncateAtWord('Corto', 30), 'Corto')
  assert.equal(truncateAtWord('  dos   espacios  ', 30), 'dos espacios')
  const stored = 'Empresa de electrodomésticos con línea de aire acondicionado; el llamado es un ajuste perfec'
  assert.equal(repairCutText(stored, stored.length), 'Empresa de electrodomésticos con línea de aire acondicionado; el llamado es un ajuste…')
  assert.equal(repairCutText('Buen ajuste con su catálogo.', 120), 'Buen ajuste con su catálogo.')
})
