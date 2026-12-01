// Run with: npm test (ts-node + Node's built-in test runner).

import assert from 'node:assert/strict'
import test from 'node:test'
import { OpportunityStatus, OpportunityOutcome } from '@prisma/client'
import {
  canTransition,
  statusLabel,
  closedLabel,
  STATUS_STEPS,
} from '../opportunity-status'

test('allowed transitions follow the flow', () => {
  assert.equal(canTransition(OpportunityStatus.NUEVA, OpportunityStatus.PROCESANDO), true)
  assert.equal(canTransition(OpportunityStatus.NUEVA, OpportunityStatus.OFERTADA), true)
  assert.equal(canTransition(OpportunityStatus.NUEVA, OpportunityStatus.DESESTIMADA), true)
  assert.equal(
    canTransition(OpportunityStatus.PROCESANDO, OpportunityStatus.PENDIENTE_RESPUESTA),
    true
  )
  assert.equal(
    canTransition(OpportunityStatus.PENDIENTE_RESPUESTA, OpportunityStatus.PROCESANDO),
    true
  )
  assert.equal(canTransition(OpportunityStatus.OFERTADA, OpportunityStatus.CERRADA), true)
  assert.equal(canTransition(OpportunityStatus.CERRADA, OpportunityStatus.OFERTADA), true)
  assert.equal(canTransition(OpportunityStatus.DESESTIMADA, OpportunityStatus.NUEVA), true)
})

test('invalid transitions are rejected', () => {
  assert.equal(canTransition(OpportunityStatus.NUEVA, OpportunityStatus.CERRADA), false)
  assert.equal(canTransition(OpportunityStatus.NUEVA, OpportunityStatus.PENDIENTE_RESPUESTA), false)
  assert.equal(canTransition(OpportunityStatus.OFERTADA, OpportunityStatus.DESESTIMADA), false)
  assert.equal(canTransition(OpportunityStatus.CERRADA, OpportunityStatus.NUEVA), false)
  assert.equal(canTransition(OpportunityStatus.DESESTIMADA, OpportunityStatus.OFERTADA), false)
})

test('labels and the stepper order', () => {
  assert.equal(statusLabel(OpportunityStatus.PENDIENTE_RESPUESTA), 'Pendiente respuesta')
  assert.equal(closedLabel(null), 'Cerrada')
  assert.equal(closedLabel(OpportunityOutcome.GANADA), 'Cerrada · Ganada')
  assert.deepEqual(STATUS_STEPS, [
    OpportunityStatus.NUEVA,
    OpportunityStatus.PROCESANDO,
    OpportunityStatus.PENDIENTE_RESPUESTA,
    OpportunityStatus.OFERTADA,
    OpportunityStatus.CERRADA,
  ])
})
