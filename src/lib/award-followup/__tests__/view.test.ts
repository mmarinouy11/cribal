// Run with: npm test (ts-node + Node's built-in test runner).

import assert from 'node:assert/strict'
import test from 'node:test'
import { parseOpeningRecord } from '../acta'
import type { ItemResult } from '../award'
import {
  autoOutcomeReason,
  awardStatusLabel,
  competitorHistory,
  competitorLine,
  offerResultHeadline,
  openingHeadline,
} from '../view'
import { ACTA_128, ACTA_69, ACTA_7044 } from './fixtures/actas'

const acta128 = parseOpeningRecord(ACTA_128)
const acta69 = parseOpeningRecord(ACTA_69)
const acta7044 = parseOpeningRecord(ACTA_7044)
const offerRows = [
  ...acta128.offerers.map((o) => ({ globalTenderId: '1391105', rut: o.rut })),
  ...acta69.offerers.map((o) => ({ globalTenderId: '1389491', rut: o.rut })),
  ...acta7044.offerers.map((o) => ({ globalTenderId: '1389707', rut: o.rut })),
]

test('the same RUT in two records is the same competitor', () => {
  const followed = new Set(['1391105', '1389491'])
  const history = competitorHistory(acta69.offerers, followed, offerRows, [])
  // In both records (CERAMICAS CASTRO too).
  const both = ['BARBADOS S A', 'BIDALCOR SOCIEDAD ANONIMA', 'CERAMICAS CASTRO S A', 'J S LTDA', 'MENASOL SOCIEDAD ANONIMA', 'MERCOLUZ S A', 'NALFER S.A.', 'TERCIR S R L']
  for (const offerer of acta69.offerers) {
    const expected = both.includes(offerer.name) ? 2 : 1
    assert.equal(history.get(offerer.rut)?.tenders, expected, offerer.name)
  }
  assert.equal(history.size, 19)
})

test('only calls the company follows count; wins by RUT, or by name without RUT', () => {
  const awards = [
    { globalTenderId: '1391105', supplierRut: '040099750014', supplierName: 'BARBADOS S A' },
    { globalTenderId: '1391105', supplierRut: '040099750014', supplierName: 'BARBADOS S A' }, // a second item: still 1 call
    { globalTenderId: '1389491', supplierRut: null, supplierName: 'Nalfer S.A.' },
    { globalTenderId: '9999999', supplierRut: '212901670010', supplierName: 'BIDALCOR SOCIEDAD ANONIMA' }, // not followed
  ]
  const history = competitorHistory(acta69.offerers, new Set(['1391105', '1389491']), offerRows, awards)
  assert.deepEqual(history.get('040099750014'), { tenders: 2, won: 1 })
  assert.deepEqual(history.get('216549380018'), { tenders: 2, won: 1 })
  assert.deepEqual(history.get('212901670010'), { tenders: 2, won: 0 })
  // Following only the INISA call: BARBADOS appears once.
  assert.deepEqual(competitorHistory(acta69.offerers, new Set(['1389491']), offerRows, awards).get('040099750014'), {
    tenders: 1,
    won: 0,
  })
  assert.equal(competitorLine({ tenders: 2, won: 1 }), 'se presentó en 2 llamados que seguís · ganó 1')
  assert.equal(competitorLine({ tenders: 1, won: 0 }), 'se presentó en 1 llamado que seguís · ganó 0')
})

test('opening headline', () => {
  assert.equal(openingHeadline(4, acta7044.openedAt), 'Se presentaron 4 oferentes · 09/12 12:00')
  assert.equal(openingHeadline(1, null), 'Se presentó 1 oferente')
})

const result = (itemNumber: number, r: ItemResult['result']): ItemResult => ({
  itemNumber,
  result: r,
  winners: r === 'NO_ADJUDICADO' ? [] : [{ name: 'X', rut: null, unitPriceNoTax: 1, currency: 'UYU' }],
  ownPrice: null,
  ownCurrency: null,
  diffPct: null,
})

test('"Resultado de tu oferta" headlines', () => {
  const base = { bidItems: null as number[] | null, offerersCount: 0, openedAt: null }
  const three = [result(1, 'GANADO'), result(2, 'PERDIDO'), result(3, 'PERDIDO')]
  assert.deepEqual(offerResultHeadline({ ...base, awardStatus: 'ADJUDICADA_PARCIAL', results: three }), {
    text: 'Ganaste 1 de 3 ítems',
    tone: 'won',
  })
  // Counted over the items the company bid on, when that is known.
  assert.equal(
    offerResultHeadline({ ...base, awardStatus: 'ADJUDICADA_PARCIAL', results: three, bidItems: [1, 2] }).text,
    'Ganaste 1 de 2 ítems'
  )
  assert.equal(
    offerResultHeadline({ ...base, awardStatus: 'ADJUDICADA_TOTAL', results: [result(1, 'PERDIDO')] }).text,
    'No resultaste adjudicado'
  )
  assert.equal(
    offerResultHeadline({ ...base, awardStatus: 'ADJUDICADA_TOTAL', results: [result(1, 'SIN_CONFIRMAR')] }).text,
    'Resultado sin confirmar'
  )
  assert.equal(offerResultHeadline({ ...base, awardStatus: 'DESIERTA', results: [] }).text, 'Llamado desierto')
  assert.equal(offerResultHeadline({ ...base, awardStatus: 'OFERTAS_RECHAZADAS', results: [] }).text, 'Llamado desierto')
  assert.equal(offerResultHeadline({ ...base, awardStatus: 'SIN_EFECTO', results: [] }).text, 'Llamado sin efecto')
  assert.deepEqual(
    offerResultHeadline({ ...base, awardStatus: null, results: [], offerersCount: 4, openedAt: acta7044.openedAt }),
    { text: 'Esperando adjudicación · acta del 09/12 con 4 oferentes', tone: 'pending' }
  )
  assert.equal(offerResultHeadline({ ...base, awardStatus: null, results: [] }).text, 'Esperando adjudicación')
})

test('award status labels and the automatic badge tooltip', () => {
  assert.equal(awardStatusLabel('ADJUDICADA_PARCIAL'), 'Adjudicada parcialmente')
  assert.equal(awardStatusLabel(null), null)
  assert.equal(awardStatusLabel('OTRO'), null)
  assert.equal(
    autoOutcomeReason('GANADA', 'ADJUDICADA_PARCIAL', [result(1, 'GANADO'), result(2, 'PERDIDO'), result(3, 'PERDIDO')]),
    'Automático: ARCE adjudicó a tu empresa 1 de 3 ítems. Si no es correcto, corregilo.'
  )
  assert.equal(
    autoOutcomeReason('DESIERTA', 'SIN_EFECTO', []),
    'Automático: ARCE publicó el llamado como sin efecto. Si no es correcto, corregilo.'
  )
})
