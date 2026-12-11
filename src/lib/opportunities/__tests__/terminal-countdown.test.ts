// Run with: npm test (ts-node + Node's built-in test runner).

import assert from 'node:assert/strict'
import test from 'node:test'
import { OpportunityOutcome, OpportunityStatus } from '@prisma/client'
import { closingCellLabel } from '../closing-cell'
import { fichaClosedBannerText, receptionSuffix, showUrgency } from '../ficha-closing'
import { isTerminalOpportunity } from '../opportunity-status'

// now = Mon 30/11/2026 18:00 Montevideo (21:00Z); closing Wed 02/12 12:00 (urgent, in the future).
const now = new Date(Date.UTC(2026, 10, 30, 21, 0, 0))
const soon = new Date(Date.UTC(2026, 11, 2, 12, 0, 0))

test('terminal = CERRADA, DESESTIMADA or a registered outcome', () => {
  assert.equal(isTerminalOpportunity({ status: OpportunityStatus.CERRADA }), true)
  assert.equal(isTerminalOpportunity({ status: OpportunityStatus.DESESTIMADA }), true)
  for (const outcome of [OpportunityOutcome.GANADA, OpportunityOutcome.PERDIDA, OpportunityOutcome.DESIERTA]) {
    assert.equal(isTerminalOpportunity({ status: OpportunityStatus.OFERTADA, outcome }), true)
  }
  for (const status of [
    OpportunityStatus.NUEVA,
    OpportunityStatus.PROCESANDO,
    OpportunityStatus.PENDIENTE_RESPUESTA,
    OpportunityStatus.OFERTADA,
  ]) {
    assert.equal(isTerminalOpportunity({ status, outcome: null }), false)
  }
})

test('a terminal opportunity with a future closing: date only, no countdown nor urgency', () => {
  const open = closingCellLabel(soon, now)
  assert.equal(open.kind === 'future' && open.secondary, 'Cierra en 2 días hábiles')
  assert.equal(open.kind === 'future' && open.tone, 'URGENTE')

  assert.deepEqual(closingCellLabel(soon, now, { terminal: true }), {
    kind: 'future',
    primary: 'Mié 02/12 12:00',
    secondary: '',
    tone: 'NORMAL',
  })
  assert.equal(showUrgency(soon, now), true)
  assert.equal(showUrgency(soon, now, true), false)
  assert.equal(receptionSuffix(soon, 2, now), '2 día(s) hábil(es)')
  assert.equal(receptionSuffix(soon, 2, now, true), '')
})

test('a past closing reads the same for terminal and open opportunities', () => {
  const past = new Date(Date.UTC(2026, 10, 27, 12, 0, 0))
  assert.deepEqual(closingCellLabel(past, now, { terminal: true }), closingCellLabel(past, now))
  assert.equal(receptionSuffix(past, 0, now, true), 'Cerrado')
})

test('the closed banner never says "cerró el" a future date (the ficha passes no label then)', () => {
  assert.equal(
    fichaClosedBannerText('cerrado', null),
    'Este llamado ya cerró. Ya no se pueden presentar ofertas. Lo conservamos como referencia de mercado.'
  )
})
