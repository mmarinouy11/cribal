// Run with: npm test (ts-node + Node's built-in test runner).

import assert from 'node:assert/strict'
import test from 'node:test'
import { createHash } from 'crypto'
import { aiCacheKey, COMPANY_INDEPENDENT_AI_KINDS, contentHash } from '../ai-cache-key'

test('company-independent kinds keep the original key (existing cache rows stay valid)', () => {
  for (const kind of COMPANY_INDEPENDENT_AI_KINDS) {
    // The pre-M2 formula: sha256(kind + "\n" + trimmed input).
    const legacy = createHash('sha256').update(`${kind}\ntexto del pliego`).digest('hex')
    assert.equal(aiCacheKey(kind, '  texto del pliego  '), legacy)
    assert.equal(aiCacheKey(kind, 'x'), contentHash(kind, 'x'))
    // A companyId does not fragment the shared cache for these kinds.
    assert.equal(aiCacheKey(kind, 'x', 'a1'), aiCacheKey(kind, 'x', 'b1'))
  }
})

test('any other kind throws without a companyId', () => {
  assert.throws(() => aiCacheKey('classification', 'same text'), /companyId/)
  assert.throws(() => aiCacheKey('proposal', 'same text', ''), /companyId/)
})

test('company-specific kinds get a per-company key for identical input', () => {
  const a = aiCacheKey('classification', 'same text', 'a1')
  const b = aiCacheKey('classification', 'same text', 'b1')
  assert.notEqual(a, b)
  assert.equal(a, aiCacheKey('classification', 'same text', 'a1')) // stable
  // …and never collides with the shared key of the same text.
  assert.notEqual(a, contentHash('classification', 'same text'))
})

test('only text-only kinds are allow-listed', () => {
  assert.deepEqual([...COMPANY_INDEPENDENT_AI_KINDS].sort(), ['object', 'pliego'])
})
