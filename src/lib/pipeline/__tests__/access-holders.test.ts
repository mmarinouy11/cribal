// Run with: npm test (ts-node + Node's built-in test runner).

import assert from 'node:assert/strict'
import test from 'node:test'
import { hasAccessHolders } from '../access-holders'

test('nobody by any path → skipped (same as the old users === 0 rule)', () => {
  assert.equal(hasAccessHolders({ directUsers: 0, orgMemberships: 0, companyAccesses: 0 }), false)
})

test('a direct user keeps the company running (today\'s behaviour)', () => {
  assert.equal(hasAccessHolders({ directUsers: 1, orgMemberships: 0, companyAccesses: 0 }), true)
})

test('reachable only through its organization (partner client company) → runs', () => {
  assert.equal(hasAccessHolders({ directUsers: 0, orgMemberships: 2, companyAccesses: 0 }), true)
})

test('reachable only through an end-client VIEWER access → runs', () => {
  assert.equal(hasAccessHolders({ directUsers: 0, orgMemberships: 0, companyAccesses: 1 }), true)
})

test('after backfill, every company with users also has memberships (identical outcome)', () => {
  // Backfill creates one OWNER membership per direct user, so the decision for
  // existing companies does not change.
  for (const users of [0, 1, 3]) {
    const before = users > 0
    const after = hasAccessHolders({ directUsers: users, orgMemberships: users, companyAccesses: 0 })
    assert.equal(after, before)
  }
})
