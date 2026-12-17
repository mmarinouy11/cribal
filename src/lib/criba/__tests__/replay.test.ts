// Run with: npm test (ts-node + Node's built-in test runner).

import assert from 'node:assert/strict'
import test from 'node:test'
import type { NormalizedTender } from '@/lib/pipeline/normalizer'
import { compareFilters, watchLine, type ReplayCompany, type ReplayRow } from '../replay'
import { legacyKeywordHit } from '../legacy-filter'

function tender(id: string, title: string, description = ''): NormalizedTender {
  return {
    tenderId: id,
    opportunityId: `arce|${id}`,
    title,
    description,
    url: `https://www.comprasestatales.gub.uy/consultas/detalle/id/${id}`,
    publicationDate: null,
    organismo: title.split('|').pop()?.trim() ?? '',
    tenderType: 'Compra Directa',
    source: 'ARCE',
  }
}

const company = (name: string, keywords: string[]): ReplayCompany => ({
  id: name,
  companyName: name,
  description: null,
  capabilities: [],
  relevantKeywords: keywords,
  excludedKeywords: [],
  excludedProducts: [],
  catalogArticleIds: [],
})

test('Tenarai: the three missed calls become candidates through their items', () => {
  const tenarai = company('Tenarai', ['desarrollo software', 'sistemas', 'consultoria informatica'])
  const rows: ReplayRow[] = [
    {
      tender: tender('1395077', 'Licitación Pública 97/2026 - Banco de Previsión Social | Gerencia de Compras', 'Proyecto SIB'),
      data: { itemNames: ['Desarrollo de software'], articleCodes: ['7061'] },
    },
    {
      tender: tender('1393895', 'Licitación Abreviada 109581/2026 - ANTEL | Compras', 'Servicios profesionales'),
      data: { itemNames: ['DESARROLLO DE SOFTWARE', 'MANTENIMIENTO DE SOFTWARE'], articleCodes: ['7061', '13175'] },
    },
    {
      tender: tender('1393132', 'Compra Directa 90122/2026 - OSE | Compras', 'Contratación de servicios'),
      data: { itemNames: ['Actualización de versión de software'], articleCodes: ['65218'] },
    },
  ]
  // The third one needs a keyword that names the item.
  const result = compareFilters(tenarai, rows, [...tenarai.relevantKeywords, 'actualizacion version software'])
  assert.equal(result.oldPassed, 0)
  assert.deepEqual(result.gained.map((e) => e.tenderId), ['1395077', '1393895', '1393132'])
  assert.equal(result.byTenderId.get('1395077')?.newHit, 'keyword "desarrollo software" (ítem)')
  assert.match(watchLine('1395077', result.byTenderId.get('1395077')), /antes no pasaba → ahora pasa por keyword "desarrollo software" \(ítem\)/)
})

test('Malu: Pando, PANEL and panceta stop passing; "pan" in the object still passes', () => {
  const malu = company('Malu panadería', ['pan', 'bizcochos'])
  const rows: ReplayRow[] = [
    { tender: tender('1', 'Compra Directa 1/2026 - ASSE | Centro Auxiliar de Pando', 'Reactivos de laboratorio') },
    { tender: tender('2', 'Compra Directa 2/2026 - ASSE | Laboratorio', 'PANEL DE GENES') },
    { tender: tender('3', 'Compra Directa 3/2026 - INAU | Compras', 'Panceta y fiambres') },
    { tender: tender('4', 'Compra Directa 4/2026 - INAU | Compras', 'Pan y bizcochos para hogares') },
  ]
  const result = compareFilters(malu, rows, malu.relevantKeywords)
  assert.equal(result.oldPassed, 4)
  assert.equal(result.newPassed, 1)
  assert.deepEqual(result.lost.map((e) => [e.tenderId, e.oldKeyword]), [['1', 'pan'], ['2', 'pan'], ['3', 'pan']])
  // What the new filter rejects goes to the triage.
  assert.deepEqual(result.triageCandidates.map((r) => r.tender.tenderId), ['1', '2', '3'])
  assert.match(watchLine('3', result.byTenderId.get('3'), 'fiambres para panadería'), /ahora pasa por triage — fiambres/)
})

test('legacy matcher reproduces the old substring behavior', () => {
  assert.equal(legacyKeywordHit(tender('1', 'Centro Auxiliar de Pando'), ['pan'], undefined, []), 'pan')
  assert.equal(legacyKeywordHit(tender('2', 'Desarrollo de software'), ['desarrollo software'], undefined, []), null)
})

test("the company's own exclusions now apply, listed apart", () => {
  const malu = { ...company('Malu panadería', ['pan', 'galletas']), excludedKeywords: ['pan rallado', 'galletas de arroz'] }
  const rows: ReplayRow[] = [
    { tender: tender('10', 'Compra Directa 10/2026 - INAU | Compras', 'Pan rallado') },
    { tender: tender('11', 'Compra Directa 11/2026 - INAU | Compras', 'Pan y bizcochos') },
    // Exclusion only in an item, keyword in the object: not excluded.
    { tender: tender('12', 'Compra Directa 12/2026 - INAU | Compras', 'Galletas'), data: { itemNames: ['Galletas de arroz'], articleCodes: [] } },
  ]
  const result = compareFilters(malu, rows, malu.relevantKeywords)
  assert.deepEqual(result.ownExcluded.map((e) => e.tenderId), ['10'])
  assert.equal(result.byTenderId.get('10')?.newExclusion, 'Exclusión de Configuración: "pan rallado"')
  assert.equal(result.newPassed, 2)
  assert.equal(result.oldPassed, 3)
})

test('replay uses the pipeline order: an awarded call is closed first and never a triage candidate', () => {
  const malu = company('Malu panadería', ['pan'])
  const awarded = tender('1385873', 'Compra Directa 89817/2026 - OSE | Compras', 'Suministro de válvulas')
  const open = tender('1399001', 'Compra Directa 1/2026 - OSE | Compras', 'Suministro de válvulas')
  const facts = new Map([['1385873', { adjudicated: true, detailClosing: null, freshDetail: true }]])
  const result = compareFilters(malu, [{ tender: awarded }, { tender: open }], malu.relevantKeywords, [], facts)
  assert.deepEqual(result.closed.map((e) => e.tenderId), ['1385873'])
  assert.deepEqual(result.triageCandidates.map((r) => r.tender.tenderId), ['1399001'])
  assert.match(result.byTenderId.get('1385873')?.newExclusion ?? '', /^cerrado: Ya adjudicada/)
})
