// Run with: npm test (ts-node + Node's built-in test runner).

import assert from 'node:assert/strict'
import test from 'node:test'
import { marketLaunchBlock, marketLaunchLabel, READ_ONLY_TOOLTIP } from '../launch'

const manager = { canManage: true, adminView: false, planReadOnly: false }

test('a CERRADA opportunity with MANAGE_COMPANY can launch the market analysis (state does not matter)', () => {
  // The rule takes no status at all: CERRADA, DESESTIMADA, OFERTADA… behave alike.
  assert.equal(marketLaunchBlock(manager), null)
})

test('admin "ver como" cannot launch it, even with MANAGE', () => {
  assert.equal(marketLaunchBlock({ ...manager, adminView: true }), 'admin_view')
  assert.ok(READ_ONLY_TOOLTIP.admin_view.includes('ver como'))
})

test('a read-only plan or a read-only role cannot launch it', () => {
  assert.equal(marketLaunchBlock({ ...manager, planReadOnly: true }), 'plan')
  assert.equal(marketLaunchBlock({ ...manager, canManage: false }), 'role')
})

test('button label', () => {
  assert.equal(marketLaunchLabel(false), 'Analizar mercado')
  assert.equal(marketLaunchLabel(true), 'Volver a analizar')
})
