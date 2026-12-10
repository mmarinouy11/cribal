// Run with: npm test (ts-node + Node's built-in test runner).

import assert from 'node:assert/strict'
import test from 'node:test'
import { awardBudget, budgetCeiling, codeCoverage, codesDone, pickLeads, type CodeFeed } from '../lead-quota'

const feed = (code: string, n: number): CodeFeed => ({
  code,
  leads: Array.from({ length: n }, (_, i) => ({ tenderId: `${code}-${i}`, url: '', feedTitle: '' })),
})

// 31 article codes (a convenio marco), each with a different number of awards in
// its ARCE feed: some empty, some short, some long.
const sizes = Array.from({ length: 31 }, (_, i) => [0, 1, 2, 5, 15, 30][i % 6])
const feeds = sizes.map((n, i) => feed(`c${i}`, n))
const perCode = (picked: { tenderId: string }[], code: string) =>
  picked.filter((l) => l.tenderId.startsWith(`${code}-`)).length

test('budget: max(40, 4 × codes), with a hard ceiling (MARKET_MAX_AWARDS)', () => {
  assert.equal(awardBudget(5), 40)
  assert.equal(awardBudget(31), 124)
  assert.equal(awardBudget(89), 200)
  assert.equal(awardBudget(89, 150), 150)
  assert.equal(budgetCeiling('120'), 120)
  assert.equal(budgetCeiling(undefined), 200)
  assert.equal(budgetCeiling('nope'), 200)
})

test('31 codes: no code with awards in its feed is left at 0; ≤ 10 per code; the total is respected', () => {
  const picked = pickLeads(feeds, 'own')
  assert.equal(picked.length, 124)
  feeds.forEach((f, i) => {
    const n = perCode(picked, f.code)
    if (sizes[i] > 0) assert.ok(n >= Math.min(3, sizes[i]), `${f.code}: ${n}`)
    else assert.equal(n, 0)
    assert.ok(n <= 10)
  })
})

test('a tight budget still reaches every code before any gets a second award', () => {
  const picked = pickLeads(feeds, 'own', { total: 40 })
  assert.equal(picked.length, 40)
  feeds.forEach((f, i) => {
    if (sizes[i] > 0) assert.ok(perCode(picked, f.code) >= 1, f.code)
  })
  // Reading order is round-robin: the first awards are each code's newest one.
  assert.deepEqual(picked.slice(0, 3).map((l) => l.tenderId), ['c1-0', 'c2-0', 'c3-0'])
})

test('after the first rounds the rest is shared one by one up to 10 per code', () => {
  const two = [feed('a', 30), feed('b', 30), feed('c', 2)]
  const picked = pickLeads(two, 'own', { total: 40 })
  assert.deepEqual(['a', 'b', 'c'].map((c) => perCode(picked, c)), [10, 10, 2])
})

test('coverage per code and the articles counter', () => {
  const small = [feed('a', 3), feed('b', 0), feed('c', 12)]
  const picked = pickLeads(small, 'own', { total: 8 })
  const ids = new Set(picked.map((l) => l.tenderId))
  assert.deepEqual(codeCoverage(small, 'own', ids), {
    a: { feed: 3, analysed: 3 },
    b: { feed: 0, analysed: 0 },
    c: { feed: 12, analysed: 5 },
  })
  assert.equal(codesDone(small, picked, new Set()), 1) // only "b" (nothing to read)
  assert.equal(codesDone(small, picked, ids), 3)
})
