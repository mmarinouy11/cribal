// Run with: npm test (ts-node + Node's built-in test runner).

import assert from 'node:assert/strict'
import test from 'node:test'
import {
  COMPANY_DELETE_STEPS,
  COMPANY_FK_DEPENDENCIES,
  orderingViolations,
  type CompanyDeleteStep,
} from '../delete-company-plan'

test('the deletion order satisfies every foreign key (children first)', () => {
  assert.deepEqual(orderingViolations(COMPANY_DELETE_STEPS), [])
})

test('chats, their messages, proposals and market analyses go before opportunities', () => {
  const pos = (s: CompanyDeleteStep) => COMPANY_DELETE_STEPS.indexOf(s)
  for (const step of ['chatMessages', 'pliegoChats', 'proposalChatMessages', 'proposalChats', 'proposals', 'marketAnalyses'] as const) {
    assert.ok(pos(step) < pos('opportunities'), `${step} before opportunities`)
  }
  assert.ok(pos('chatMessages') < pos('pliegoChats'))
  assert.ok(pos('proposalChatMessages') < pos('proposalChats'))
})

test('the organization is the very last step', () => {
  assert.equal(COMPANY_DELETE_STEPS[COMPANY_DELETE_STEPS.length - 1], 'organization')
})

test('a wrong order is reported', () => {
  const swapped = COMPANY_DELETE_STEPS.filter((s) => s !== 'pliegoChats')
  const bad: CompanyDeleteStep[] = [...swapped, 'pliegoChats'] // pliegoChats after opportunities
  const v = orderingViolations(bad)
  assert.ok(v.includes('pliegoChats must be deleted before opportunities'))
  assert.ok(v.includes('chatMessages must be deleted before pliegoChats') === false)
})

test('every step referenced by a dependency exists in the plan', () => {
  for (const [child, parent] of COMPANY_FK_DEPENDENCIES) {
    assert.ok(COMPANY_DELETE_STEPS.includes(child), child)
    assert.ok(COMPANY_DELETE_STEPS.includes(parent), parent)
  }
})
