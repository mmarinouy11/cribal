// Run with: npm test (ts-node + Node's built-in test runner).

import assert from 'node:assert/strict'
import test from 'node:test'
import { actaCandidates } from '../offerers'

const doc = (name: string, dir = 'Aclaraciones') => ({
  name,
  url: `https://www.comprasestatales.gub.uy/${dir}/${name}`,
})

test('acta candidates: named actas first, then clarifications newest first, never the pliego', () => {
  const docs = [
    doc('pliego_1389707.pdf', 'Pliegos'),
    doc('pedido_1389707.pdf'),
    doc('aclar_llamado_1389707_1.pdf'),
    doc('anexo_1.pdf'),
    doc('aclar_llamado_1389707_2.pdf'),
    doc('acta_apertura_1389707.pdf'),
  ]
  assert.deepEqual(
    actaCandidates(docs).map((d) => d.name),
    ['acta_apertura_1389707.pdf', 'aclar_llamado_1389707_2.pdf', 'aclar_llamado_1389707_1.pdf']
  )
})

test('acta candidates: at most three downloads per check', () => {
  const docs = Array.from({ length: 6 }, (_, i) => doc(`aclar_llamado_1_${i}.pdf`))
  assert.equal(actaCandidates(docs).length, 3)
})
