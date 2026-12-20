// Run with: npm test (ts-node + Node's built-in test runner).
//
// Per item: "No ofertaste" vs "Perdido", decided by evidence of which items
// the company offered on (its quote in Cribal, its uploaded offers report).

import assert from 'node:assert/strict'
import test from 'node:test'
import { automaticOutcome, itemResults, type AwardLineRow } from '../award'
import { bidItemsFrom, reportItemsOf, type BidEvidenceInput } from '../bid-evidence'
import { autoOutcomeReason, ITEM_RESULT_LABEL, offerResultHeadline } from '../view'

// 1387662, as published: item 1 (software de sistema operativo) not awarded;
// item 2 (licencia, 350 u.) to URUDATA; item 3 (licencia, 5 u.) to TELEMOVIL.
const line = (itemNumber: number, supplierName: string, supplierRut: string, unitPriceNoTax: number): AwardLineRow => ({
  itemNumber,
  articleCode: null,
  supplierName,
  supplierRut,
  unitPriceNoTax,
  currency: 'UYU',
  quantity: null,
  variation: null,
  resolution: null,
  awardedAt: null,
})
const AWARD_1387662 = [
  line(2, 'URUDATA S.A.', '211801770015', 1421.51),
  line(3, 'TELEMOVIL URUGUAY S.A', '211406340011', 6609.84),
]
const TENARAI = { rut: '216526000014', legalName: 'Tenarai S.A.' }

// Tenarai's uploaded offers report: it offered on item 2 only.
const REPORT: BidEvidenceInput['report'] = {
  ownSupplierName: 'TENARAI S.A.',
  lines: [
    { itemNumber: 1, supplierName: 'TELEMOVIL URUGUAY S.A' },
    { itemNumber: 2, supplierName: 'TENARAI S.A.' },
    { itemNumber: 2, supplierName: 'URUDATA S.A.' },
    { itemNumber: 3, supplierName: 'TELEMOVIL URUGUAY S.A' },
  ],
}

const resultsWith = (evidence: BidEvidenceInput) =>
  itemResults(AWARD_1387662, TENARAI, [], bidItemsFrom(evidence), reportItemsOf(evidence))

test('bid items: priced quote lines and the company lines of the report; null without either', () => {
  assert.equal(bidItemsFrom({ quote: [], report: null }), null)
  // A quote without prices says nothing.
  assert.equal(bidItemsFrom({ quote: [{ itemNumber: 1, unitPrice: null }], report: null }), null)
  // A report where the company was not identified says nothing.
  assert.equal(bidItemsFrom({ quote: [], report: { ...REPORT, ownSupplierName: null } }), null)
  assert.deepEqual([...(bidItemsFrom({ quote: [], report: REPORT }) ?? [])], [2])
  assert.deepEqual(
    [...(bidItemsFrom({ quote: [{ itemNumber: 3, unitPrice: 6500 }], report: REPORT }) ?? [])].sort(),
    [2, 3]
  )
  assert.deepEqual(reportItemsOf({ quote: [], report: REPORT }), [1, 2, 3])
})

test('1387662 with the offers report: item 2 lost (Urudata won), items 1 and 3 "No ofertaste"', () => {
  const results = resultsWith({ quote: [], report: REPORT })
  assert.deepEqual(
    results.map((r) => [r.itemNumber, r.result, r.winners[0]?.name ?? null]),
    [
      [1, 'NO_OFERTADO', null],
      [2, 'PERDIDO', 'URUDATA S.A.'],
      [3, 'NO_OFERTADO', 'TELEMOVIL URUGUAY S.A'],
    ]
  )
  assert.deepEqual(
    results.map((r) => ITEM_RESULT_LABEL[r.result]),
    ['No ofertaste', 'Perdido', 'No ofertaste']
  )
  // The outcome is decided by item 2 only; item 3 is not a loss.
  const outcome = automaticOutcome({ awardStatus: 'ADJUDICADA_PARCIAL', results, bid: true, status: 'OFERTADA', outcomeSource: null })
  assert.equal(outcome, 'PERDIDA')
  const headline = offerResultHeadline({ awardStatus: 'ADJUDICADA_PARCIAL', results, bidItems: [2], offerersCount: 3, openedAt: null })
  assert.deepEqual(headline, { text: 'No resultaste adjudicado', tone: 'lost' })
})

test('1387662 without any source of items: "Adjudicado a X", unqualified', () => {
  const results = resultsWith({ quote: [], report: null })
  assert.deepEqual(
    results.map((r) => [r.itemNumber, r.result]),
    [
      [2, 'ADJUDICADO_A_OTRO'],
      [3, 'ADJUDICADO_A_OTRO'],
    ]
  )
  // It bid (OFERTADA) and nothing was awarded to it: still a loss overall.
  assert.equal(
    automaticOutcome({ awardStatus: 'ADJUDICADA_PARCIAL', results, bid: true, status: 'OFERTADA', outcomeSource: null }),
    'PERDIDA'
  )
})

test('uploading the report recomputes: a bid only on the unawarded item 1 is no loss', () => {
  const before = resultsWith({ quote: [], report: null })
  const base = { awardStatus: 'ADJUDICADA_PARCIAL' as const, bid: true, status: 'OFERTADA' as const, outcomeSource: 'AUTO' as const }
  assert.equal(automaticOutcome({ ...base, results: before }), 'PERDIDA')
  const onlyItem1: BidEvidenceInput['report'] = {
    ownSupplierName: 'TENARAI S.A.',
    lines: [
      { itemNumber: 1, supplierName: 'TENARAI S.A.' },
      { itemNumber: 2, supplierName: 'URUDATA S.A.' },
      { itemNumber: 3, supplierName: 'TELEMOVIL URUGUAY S.A' },
    ],
  }
  const after = resultsWith({ quote: [], report: onlyItem1 })
  assert.deepEqual(
    after.map((r) => [r.itemNumber, r.result]),
    [
      [1, 'NO_ADJUDICADO'],
      [2, 'NO_OFERTADO'],
      [3, 'NO_OFERTADO'],
    ]
  )
  assert.equal(automaticOutcome({ ...base, results: after }), null)
  assert.equal(
    offerResultHeadline({ awardStatus: 'ADJUDICADA_PARCIAL', results: after, bidItems: [1], offerersCount: 3, openedAt: null }).text,
    'El ítem que ofertaste no se adjudicó'
  )
})

test('won items are counted over what the company offered on, not over the whole call', () => {
  const won = [line(2, 'TENARAI S.A.', TENARAI.rut, 1400), AWARD_1387662[1]]
  const results = itemResults(won, TENARAI, [], bidItemsFrom({ quote: [], report: REPORT }), reportItemsOf({ quote: [], report: REPORT }))
  assert.deepEqual(results.map((r) => r.result), ['NO_OFERTADO', 'GANADO', 'NO_OFERTADO'])
  assert.equal(
    offerResultHeadline({ awardStatus: 'ADJUDICADA_PARCIAL', results, bidItems: [2], offerersCount: 3, openedAt: null }).text,
    'Ganaste 1 de 1 ítem'
  )
  assert.equal(
    autoOutcomeReason('GANADA', 'ADJUDICADA_PARCIAL', results),
    'Automático: ARCE adjudicó a tu empresa 1 de 1 ítem. Si no es correcto, corregilo.'
  )
})
