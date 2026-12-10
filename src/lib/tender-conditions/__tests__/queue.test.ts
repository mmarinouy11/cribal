import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  dailyCap,
  enqueueAction,
  isDue,
  MAX_ATTEMPTS,
  needsRegeneration,
  pickNext,
  retryDelayMs,
  type QueueRow,
} from '../queue'
import { SCHEMA_VERSION } from '../schema'
import { estimateInputTokens, parseIdList, parseLimit, planConditionsBackfill } from '../backfill'

const NOW = new Date('2026-12-10T15:00:00Z')
const MIN = 60 * 1000

function row(id: string, status: string, attempts: number, minutesAgo: number, createdMinutesAgo = minutesAgo): QueueRow {
  return {
    globalTenderId: id,
    status,
    attempts,
    updatedAt: new Date(NOW.getTime() - minutesAgo * MIN),
    createdAt: new Date(NOW.getTime() - createdMinutesAgo * MIN),
  }
}

test('daily cap: env value when a positive integer, else 80', () => {
  assert.equal(dailyCap(undefined), 80)
  assert.equal(dailyCap('25'), 25)
  assert.equal(dailyCap('0'), 80)
  assert.equal(dailyCap('abc'), 80)
  assert.equal(dailyCap('2.5'), 80)
})

test('backoff doubles per attempt and failed rows stop after 3 attempts', () => {
  assert.equal(retryDelayMs(1), 10 * MIN)
  assert.equal(retryDelayMs(2), 20 * MIN)
  assert.equal(isDue(row('a', 'PENDING', 0, 0), NOW), true)
  assert.equal(isDue(row('a', 'FAILED', 1, 5), NOW), false)
  assert.equal(isDue(row('a', 'FAILED', 1, 11), NOW), true)
  assert.equal(isDue(row('a', 'FAILED', 2, 15), NOW), false)
  assert.equal(isDue(row('a', 'FAILED', MAX_ATTEMPTS, 600), NOW), false)
  assert.equal(isDue(row('a', 'READY', 1, 600), NOW), false)
})

test('pickNext: high priority first and past the cap; the rest oldest first within the cap', () => {
  const rows = [row('new', 'PENDING', 0, 1), row('old', 'PENDING', 0, 30), row('mid', 'FAILED', 1, 20, 25)]
  const base = { rows, running: new Set<string>(), now: NOW, slots: 2, cap: 80, generatedToday: 0 }
  assert.deepEqual(pickNext({ ...base, high: [] }), ['old', 'mid'])
  assert.deepEqual(pickNext({ ...base, high: ['ficha'] }), ['ficha', 'old'])
  // Cap reached: only the high-priority one.
  assert.deepEqual(pickNext({ ...base, high: ['ficha'], generatedToday: 80 }), ['ficha'])
  assert.deepEqual(pickNext({ ...base, high: [], generatedToday: 79 }), ['old'])
  // Running ones are not picked twice.
  assert.deepEqual(pickNext({ ...base, high: ['old'], running: new Set(['old']) }), ['mid', 'new'])
})

test('enqueueAction: what each state does', () => {
  assert.equal(enqueueAction(null, {}), 'create')
  assert.equal(enqueueAction({ status: 'READY', attempts: 1 }, {}), 'skip')
  assert.equal(enqueueAction({ status: 'READY', attempts: 1 }, { force: true }), 'reset')
  assert.equal(enqueueAction({ status: 'NO_DOCUMENTS', attempts: 1 }, { priority: 'high' }), 'skip')
  assert.equal(enqueueAction({ status: 'RUNNING', attempts: 1 }, { force: true }), 'skip')
  assert.equal(enqueueAction({ status: 'PENDING', attempts: 0 }, {}), 'skip')
  assert.equal(enqueueAction({ status: 'PENDING', attempts: 0 }, { priority: 'high' }), 'keep')
  assert.equal(enqueueAction({ status: 'FAILED', attempts: 1 }, {}), 'skip')
  assert.equal(enqueueAction({ status: 'FAILED', attempts: 1 }, { priority: 'high' }), 'keep')
  assert.equal(enqueueAction({ status: 'FAILED', attempts: 3 }, { priority: 'high' }), 'skip')
  assert.equal(enqueueAction({ status: 'FAILED', attempts: 3 }, { retry: true }), 'reset')
})

test('needsRegeneration: new document links or another schema version', () => {
  const data = {
    summaryMd: 'x',
    requirements: [],
    quoting: { currency: null, vatBasis: null, partialItemsAllowed: null, maxPrice: null, priceAdjustment: null },
    dates: { siteVisit: null, questionsDeadline: null, opening: null, deliveryMaxDays: null, offerValidityDays: null },
    evaluationCriteria: [],
    documents: [{ name: 'pliego.pdf', url: 'https://www.comprasestatales.gub.uy/Pliegos/pliego.pdf' }],
    verification: { total: 0, verified: 0 },
  }
  const ready = { status: 'READY', schemaVersion: SCHEMA_VERSION, data }
  const same = '<a href="/Pliegos/pliego.pdf">Pliego</a>'
  const annex = same + '<a href="/Aclaraciones/aclaracion-1.pdf">Aclaración 1</a>'
  assert.equal(needsRegeneration(ready, same), false)
  assert.equal(needsRegeneration(ready, null), false)
  assert.equal(needsRegeneration(ready, annex), true)
  assert.equal(needsRegeneration({ ...ready, schemaVersion: SCHEMA_VERSION - 1 }, same), true)
  assert.equal(needsRegeneration({ ...ready, status: 'FAILED' }, annex), false)
})

test('backfill plan: skips READY of this version unless named in IDS; LIMIT; unknown calls', () => {
  const known = new Set(['a', 'b', 'c', 'd'])
  const existing = new Map([
    ['a', { status: 'READY', schemaVersion: SCHEMA_VERSION, attempts: 1 }],
    ['b', { status: 'READY', schemaVersion: SCHEMA_VERSION - 1, attempts: 1 }],
    ['c', { status: 'FAILED', schemaVersion: SCHEMA_VERSION, attempts: 1 }],
  ])
  const base = { known, existing, ids: null, limit: 20 }
  assert.deepEqual(planConditionsBackfill({ ...base, candidates: ['a', 'b', 'c', 'd', 'x', 'd'] }), {
    take: ['b', 'c', 'd'],
    skippedReady: 1,
    skippedSettled: 0,
    unknown: 1,
  })
  assert.deepEqual(planConditionsBackfill({ ...base, candidates: ['a', 'b', 'c', 'd'], limit: 2 }).take, ['b', 'c'])
  assert.deepEqual(planConditionsBackfill({ ...base, candidates: [], ids: ['a'] }).take, ['a'])
  assert.deepEqual(parseIdList(' 1389707, 1383180 ,'), ['1389707', '1383180'])
  assert.equal(parseIdList(''), null)
  assert.equal(parseLimit(undefined), 20)
  assert.equal(parseLimit('5'), 5)
  assert.equal(estimateInputTokens(35_000), 2500 + 10_000)
  assert.equal(estimateInputTokens(null), estimateInputTokens(1_000_000))
})

test('backfill FORCE: NO_DOCUMENTS and FAILED rows out of attempts only with FORCE=1', () => {
  const known = new Set(['nodocs', 'spent', 'retrying'])
  const existing = new Map([
    ['nodocs', { status: 'NO_DOCUMENTS', schemaVersion: SCHEMA_VERSION, attempts: 1 }],
    ['spent', { status: 'FAILED', schemaVersion: SCHEMA_VERSION, attempts: MAX_ATTEMPTS }],
    ['retrying', { status: 'FAILED', schemaVersion: SCHEMA_VERSION, attempts: 1 }],
  ])
  const base = { candidates: ['nodocs', 'spent', 'retrying'], known, existing, ids: null, limit: 20 }
  const plain = planConditionsBackfill(base)
  assert.deepEqual(plain.take, ['retrying'])
  assert.equal(plain.skippedSettled, 2)
  assert.deepEqual(planConditionsBackfill({ ...base, force: true }).take, ['nodocs', 'spent', 'retrying'])
})
