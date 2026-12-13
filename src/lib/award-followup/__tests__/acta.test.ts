// Run with: npm test (ts-node + Node's built-in test runner).

import assert from 'node:assert/strict'
import test from 'node:test'
import {
  normalizeRut,
  openingNotice,
  openingTransition,
  parseOpeningDate,
  parseOpeningRecord,
} from '../acta'
import { ACTA_128, ACTA_69, ACTA_7044 } from './fixtures/actas'

test('CD 7044/2026: date and the four offerers', () => {
  const record = parseOpeningRecord(ACTA_7044)
  assert.equal(record.openedAt?.toISOString(), '2026-12-09T12:00:00.000Z') // 12:00 PM, wall time
  assert.deepEqual(record.offerers, [
    { rut: '216526000014', name: 'BICLIMA SRL' },
    { rut: '130188730018', name: 'ELDUAYEN VALLEJO PABLO FEDERICO' },
    { rut: '215506910017', name: 'ELECTROAIRE SRL' },
    { rut: '215943360014', name: 'GASTELUMENDI MARQUEZ ALEJANDRO JOSE' },
  ])
})

test('CD 128/2026: the 12 offerers, AM opening, multi-word names', () => {
  const record = parseOpeningRecord(ACTA_128)
  assert.equal(record.openedAt?.toISOString(), '2026-12-08T10:00:00.000Z')
  assert.equal(record.offerers.length, 12)
  assert.deepEqual(record.offerers[0], { rut: '040099750014', name: 'BARBADOS S A' })
  assert.deepEqual(record.offerers[7], { rut: '216549380018', name: 'NALFER S.A.' })
  assert.deepEqual(record.offerers[8], { rut: '190248260016', name: 'PEDRAGOSA FERNANDEZ ALFONSO JAVIER' })
  assert.deepEqual(record.offerers[11], { rut: '210908930011', name: 'TERCIR S R L' })
})

test('CD 69/2026: the 19 offerers, a two-line organismo header, names with periods and single letters', () => {
  const record = parseOpeningRecord(ACTA_69)
  assert.equal(record.openedAt?.toISOString(), '2026-12-04T10:00:00.000Z')
  assert.equal(record.offerers.length, 19)
  const names = record.offerers.map((o) => o.name)
  assert.equal(names[0], 'ACLAN S.A.')
  assert.ok(names.includes('NALFER S.A.'))
  assert.equal(record.offerers.find((o) => o.name === 'D Y D S A')?.rut, '212209280014')
  assert.equal(names[18], 'WALAN LTDA')
  // PEDRAGOSA is in the CD 128 record, not in this one.
  assert.ok(!names.some((n) => n.startsWith('PEDRAGOSA')))
})

test('PDF text with the table lines joined still splits the offerers', () => {
  const joined = ACTA_7044.replace(/\nRUT /g, ' RUT ').replace(/\nLos oferentes/, ' Los oferentes')
  const record = parseOpeningRecord(joined)
  assert.equal(record.offerers.length, 4)
  assert.equal(record.offerers[3].name, 'GASTELUMENDI MARQUEZ ALEJANDRO JOSE')
  for (const [acta, count] of [[ACTA_128, 12], [ACTA_69, 19]] as const) {
    const flat = parseOpeningRecord(acta.replace(/\nRUT /g, ' RUT ').replace(/\nLos oferentes/, ' Los oferentes'))
    assert.deepEqual(flat.offerers, parseOpeningRecord(acta).offerers)
    assert.equal(flat.offerers.length, count)
  }
})

test('opening date: 12 AM / 12 PM, four-digit year, invalid', () => {
  assert.equal(parseOpeningDate('01/02/26 12:30 AM')?.toISOString(), '2026-02-01T00:30:00.000Z')
  assert.equal(parseOpeningDate('01/02/2026 03:15 PM')?.toISOString(), '2026-02-01T15:15:00.000Z')
  assert.equal(parseOpeningDate('01/02/26 15:15')?.toISOString(), '2026-02-01T15:15:00.000Z')
  assert.equal(parseOpeningDate('31/02/26 10:00 AM'), null)
  assert.equal(parseOpeningDate('sin fecha'), null)
})

test('RUT normalization keeps digits only', () => {
  assert.equal(normalizeRut('21.652.600-0014'), '216526000014')
  assert.equal(normalizeRut(' 216526000014 '), '216526000014')
  assert.equal(normalizeRut(''), null)
  assert.equal(normalizeRut(null), null)
})

const offerers = parseOpeningRecord(ACTA_7044).offerers
const openedAt = new Date('2026-12-09T12:00:00.000Z')

test('company in the record: pre-bid statuses move to OFERTADA', () => {
  for (const status of ['NUEVA', 'PROCESANDO', 'PENDIENTE_RESPUESTA'] as const) {
    assert.equal(openingTransition(status, '21.652.600-0014', offerers), 'OFERTADA')
  }
  assert.equal(openingTransition('OFERTADA', '216526000014', offerers), null)
  assert.equal(openingTransition('DESESTIMADA', '216526000014', offerers), null)
  assert.equal(openingTransition('PROCESANDO', '999999999999', offerers), null)
  assert.equal(openingTransition('PROCESANDO', null, offerers), null)
})

test('ficha notices', () => {
  assert.deepEqual(
    openingNotice({ status: 'OFERTADA', statusSource: null, companyRut: '999999999999', offerers, openedAt }),
    {
      kind: 'not-in-acta',
      text: 'Tu empresa no figura entre los oferentes del acta de apertura (09/12 12:00). Verificá que la oferta se haya cargado en el portal.',
    }
  )
  assert.deepEqual(openingNotice({ status: 'PROCESANDO', statusSource: null, companyRut: '', offerers, openedAt }), {
    kind: 'no-rut',
    text: 'Cargá el RUT de la empresa para confirmar tu oferta automáticamente',
    href: '/perfil',
  })
  assert.equal(
    openingNotice({ status: 'OFERTADA', statusSource: 'ACTA_APERTURA', companyRut: '216526000014', offerers, openedAt })?.kind,
    'confirmed-by-acta'
  )
  assert.equal(openingNotice({ status: 'OFERTADA', statusSource: null, companyRut: '216526000014', offerers, openedAt }), null)
  assert.equal(openingNotice({ status: 'OFERTADA', statusSource: null, companyRut: null, offerers: [], openedAt }), null)
  assert.equal(openingNotice({ status: 'DESESTIMADA', statusSource: null, companyRut: null, offerers, openedAt }), null)
})
