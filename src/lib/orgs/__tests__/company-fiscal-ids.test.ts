import assert from 'node:assert/strict'
import test from 'node:test'
import { newCompanyFiscalIds } from '../company-input'
import { LEGAL_NAME_ERRORS, RUT_ERRORS } from '../../rut-uy'

test('alta: a company in Uruguay (the default) needs a valid RUT and razón social', () => {
  assert.deepEqual(newCompanyFiscalIds({}), { ok: false, error: RUT_ERRORS.required })
  assert.deepEqual(newCompanyFiscalIds({ rut: '216526000014', country: 'Uruguay' }), { ok: false, error: LEGAL_NAME_ERRORS.required })
  assert.deepEqual(newCompanyFiscalIds({ rut: '216526000015', legalName: 'BICLIMA SRL' }), { ok: false, error: RUT_ERRORS.checkDigit })
  assert.deepEqual(newCompanyFiscalIds({ rut: '21.652.600-0014', legalName: ' BICLIMA SRL ' }), {
    ok: true,
    legalName: 'BICLIMA SRL',
    rut: '216526000014',
  })
})

test('alta: elsewhere they are optional, but what is filled must be valid', () => {
  assert.deepEqual(newCompanyFiscalIds({ country: 'Argentina' }), { ok: true, legalName: null, rut: null })
  assert.deepEqual(newCompanyFiscalIds({ country: 'Argentina', rut: '123' }), { ok: false, error: RUT_ERRORS.length })
})
