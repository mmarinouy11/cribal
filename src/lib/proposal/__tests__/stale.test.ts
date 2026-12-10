// Run with: npm test (ts-node + Node's built-in test runner).

import assert from 'node:assert/strict'
import test from 'node:test'
import { quoteChangedAfterText } from '../stale'

const generatedAt = new Date('2026-12-10T12:00:00Z')

test('the text is stale when a quote line was saved after it was generated', () => {
  const proposal = { fullText: 'PROPUESTA ECONÓMICA REFERENCIAL: …', generatedAt }
  assert.equal(quoteChangedAfterText(proposal, [{ updatedAt: '2026-12-10T12:05:00Z' }]), true)
  assert.equal(quoteChangedAfterText(proposal, [{ updatedAt: '2026-12-10T11:55:00Z' }]), false)
  assert.equal(quoteChangedAfterText(proposal, []), false)
})

test('no warning without a text', () => {
  assert.equal(quoteChangedAfterText(null, [{ updatedAt: '2026-12-10T12:05:00Z' }]), false)
  assert.equal(quoteChangedAfterText({ fullText: '  ', generatedAt }, [{ updatedAt: '2026-12-10T12:05:00Z' }]), false)
})
