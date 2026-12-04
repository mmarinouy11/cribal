// Run with: npm test (ts-node + Node's built-in test runner).

import assert from 'node:assert/strict'
import test from 'node:test'
import { canAddCompany, companyLimit, COMPANY_LIMIT_MESSAGE, PLAN_LABELS } from '../plans'

test('limits by organization kind: EMPRESA 1, SOCIO 5, RED unlimited', () => {
  assert.equal(companyLimit('EMPRESA'), 1)
  assert.equal(companyLimit('SOCIO'), 5)
  assert.equal(companyLimit('RED'), null)
})

test('EMPRESA: only its first company', () => {
  assert.equal(canAddCompany({ kind: 'EMPRESA' }, 0), true)
  assert.equal(canAddCompany({ kind: 'EMPRESA' }, 1), false)
})

test('SOCIO: up to 5, blocked at the 6th', () => {
  for (const n of [0, 1, 4]) assert.equal(canAddCompany({ kind: 'SOCIO' }, n), true)
  assert.equal(canAddCompany({ kind: 'SOCIO' }, 5), false)
  assert.equal(canAddCompany({ kind: 'SOCIO' }, 9), false)
})

test('RED: no limit', () => {
  assert.equal(canAddCompany({ kind: 'RED' }, 500), true)
})

test('labels and limit message', () => {
  assert.equal(PLAN_LABELS.EMPRESA, 'Empresa')
  assert.equal(PLAN_LABELS.SOCIO, 'Socio · prueba')
  assert.equal(COMPANY_LIMIT_MESSAGE, 'Con la prueba podés tener hasta 5 clientes. Escribinos para sumar más.')
})
