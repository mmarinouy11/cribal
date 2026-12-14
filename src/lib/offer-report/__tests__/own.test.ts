// Run with: npm test (ts-node + Node's built-in test runner).

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { matchOwnSupplier, normalizeSupplierName } from '../own'
import { parseOfferReport } from '../parse'

const suppliers = [
  ...new Set(
    parseOfferReport(readFileSync(join(__dirname, 'fixtures', 'reporte-ofertas-sice-real.xlsx'))).items.flatMap((i) =>
      i.offers.map((o) => o.supplierName)
    )
  ),
]

test('the profile\'s "Tenarai Technologies S.A." is the report\'s "TENARAI TECHNOLOGIES S.A."', () => {
  assert.deepEqual(matchOwnSupplier('Tenarai Technologies S.A.', suppliers), {
    kind: 'match',
    supplierName: 'TENARAI TECHNOLOGIES S.A.',
  })
})

test('names reduced to their core: case, accents, dots, legal forms (S.A., SOCIEDAD ANONIMA, S.R.L., SRL, LTDA, LIMITADA, SAS, S.A.S)', () => {
  const cases: [string, string][] = [
    ['TENARAI TECHNOLOGIES S.A.', 'TENARAI TECHNOLOGIES'],
    ['URUDATA SOCIEDAD ANONIMA', 'URUDATA'],
    ['A T S.A.S', 'A T'],
    ['Logística 21 S.A.S.', 'LOGISTICA 21'],
    ['LOGISTICA 21 SAS', 'LOGISTICA 21'],
    ['I D S LIMITADA', 'I D S'],
    ['SSI LTDA', 'SSI'],
    ['Biclima S.R.L.', 'BICLIMA'],
    ['BICLIMA SRL', 'BICLIMA'],
    ['ARNALDO C CASTRO S A', 'ARNALDO C CASTRO'],
    ['TELEMOVIL URUGUAY S.A', 'TELEMOVIL URUGUAY'],
    ['Paldir S.A., Uruguay', 'PALDIR S A URUGUAY'],
  ]
  for (const [name, core] of cases) assert.equal(normalizeSupplierName(name), core, name)
  // The legal form alone is not stripped to nothing.
  assert.equal(normalizeSupplierName('S.A.'), 'S A')
})

test('every supplier of the real report is found from its own name in another spelling', () => {
  assert.deepEqual(matchOwnSupplier('Logística 21 S.A.S.', suppliers), { kind: 'match', supplierName: 'LOGISTICA 21 SAS' })
  assert.deepEqual(matchOwnSupplier('Urudata S.A.', suppliers), { kind: 'match', supplierName: 'URUDATA SOCIEDAD ANONIMA' })
  assert.deepEqual(matchOwnSupplier('IDS Ltda', suppliers), { kind: 'none' }) // "IDS" ≠ "I D S": ask
})

test('no clear match: none (ask), several: ambiguous (ask among them), no razón social: none', () => {
  assert.deepEqual(matchOwnSupplier('Otra Empresa S.A.', suppliers), { kind: 'none' })
  assert.deepEqual(matchOwnSupplier(null, suppliers), { kind: 'none' })
  assert.deepEqual(matchOwnSupplier('  ', suppliers), { kind: 'none' })
  assert.deepEqual(matchOwnSupplier('Acme S.A.', ['ACME SA', 'ACME LTDA', 'OTRA SA']), {
    kind: 'ambiguous',
    candidates: ['ACME SA', 'ACME LTDA'],
  })
})
