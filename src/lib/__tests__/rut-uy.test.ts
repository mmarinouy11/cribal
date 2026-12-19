import assert from 'node:assert/strict'
import test from 'node:test'
import {
  fiscalIdsProblems,
  LEGAL_NAME_ERRORS,
  RUT_ERRORS,
  rutCheckDigit,
  suggestMoveToRut,
  validateFiscalIds,
  validateLegalName,
  validateRut,
} from '../rut-uy'

// Real RUTs published by ARCE (acta / adjudication fixtures).
const REAL = ['216526000014', '210908930011', '215506910017', '212209280014', '212901670010', '215943360014', '216549380018', '040099750014', '130188730018', '190248260016']

test('validateRut: real RUTs validate (DGI módulo 11)', () => {
  for (const rut of REAL) assert.deepEqual(validateRut(rut), { ok: true, normalized: rut, error: null }, rut)
})

test('validateRut: wrong check digit', () => {
  assert.deepEqual(validateRut('216526000015'), { ok: false, normalized: '216526000015', error: RUT_ERRORS.checkDigit })
  // Remainder 1: no valid check digit exists.
  assert.equal(rutCheckDigit('21652600009'), null)
  assert.equal(validateRut('216526000099').error, RUT_ERRORS.checkDigit)
})

test('validateRut: wrong length, letters, empty', () => {
  assert.equal(validateRut('21652600001').error, RUT_ERRORS.length)
  assert.equal(validateRut('2165260000140').error, RUT_ERRORS.length)
  assert.equal(validateRut('21652600001A').error, RUT_ERRORS.length)
  assert.equal(validateRut('  ').error, RUT_ERRORS.required)
})

test('validateRut: spaces, dots and dashes are removed', () => {
  assert.deepEqual(validateRut(' 21.652.600-0014 '), { ok: true, normalized: '216526000014', error: null })
  assert.deepEqual(validateRut('21 652 600 001 4'), { ok: true, normalized: '216526000014', error: null })
})

test('razón social: required with a RUT, ≥ 3 characters, not only numbers', () => {
  assert.equal(validateLegalName('BICLIMA SRL', true), null)
  assert.equal(validateLegalName('', true), LEGAL_NAME_ERRORS.required)
  assert.equal(validateLegalName('', false), null)
  assert.equal(validateLegalName('AB', true), LEGAL_NAME_ERRORS.tooShort)
  assert.equal(validateLegalName('216526000014', true), LEGAL_NAME_ERRORS.onlyNumbers)
  assert.equal(validateLegalName('21.652.600-0014', true), LEGAL_NAME_ERRORS.onlyNumbers)
  assert.equal(validateLegalName('3M Uruguay', true), null)
})

test('a RUT in the razón social with an empty RUT: suggest moving it', () => {
  assert.equal(suggestMoveToRut('216526000014', ''), true)
  assert.equal(suggestMoveToRut('21.652.600-0014', ' '), true)
  assert.equal(suggestMoveToRut('216526000014', '210908930011'), false) // RUT already there
  assert.equal(suggestMoveToRut('216526000015', ''), false) // not a valid RUT
  assert.equal(suggestMoveToRut('BICLIMA SRL', ''), false)
})

test('validateFiscalIds: existing companies may leave both empty; new ones may not; a RUT needs its razón social', () => {
  assert.equal(validateFiscalIds({ legalName: '', rut: '' }, false).ok, true)
  const neu = validateFiscalIds({ legalName: '', rut: '' }, true)
  assert.deepEqual([neu.ok, neu.rutError, neu.legalNameError], [false, RUT_ERRORS.required, LEGAL_NAME_ERRORS.required])
  assert.equal(validateFiscalIds({ legalName: '', rut: '216526000014' }, false).legalNameError, LEGAL_NAME_ERRORS.required)
  assert.deepEqual(validateFiscalIds({ legalName: ' BICLIMA SRL ', rut: '21.652.600-0014' }, true), {
    ok: true,
    legalNameError: null,
    rutError: null,
    rut: '216526000014',
    legalName: 'BICLIMA SRL',
  })
})

test('fiscalIdsProblems: what is missing or invalid in a stored pair', () => {
  assert.deepEqual(fiscalIdsProblems('BICLIMA SRL', '216526000014'), [])
  assert.deepEqual(fiscalIdsProblems(null, null).map((p) => p.problem), ['falta RUT', 'falta razón social'])
  assert.deepEqual(fiscalIdsProblems('216526000014', '216526000015'), [
    { problem: 'RUT inválido', detail: RUT_ERRORS.checkDigit },
    { problem: 'razón social inválida', detail: LEGAL_NAME_ERRORS.onlyNumbers },
  ])
})
