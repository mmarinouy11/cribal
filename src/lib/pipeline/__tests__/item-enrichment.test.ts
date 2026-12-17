// Run with: npm test (ts-node + Node's built-in test runner).

import assert from 'node:assert/strict'
import test from 'node:test'
import { enrichLogLine, forEachConcurrent, selectForEnrichment, withRetry } from '../item-enrichment'

const NOW = new Date('2026-12-16T15:00:00Z')
const day = (n: number) => new Date(NOW.getTime() - n * 24 * 60 * 60 * 1000)
const row = (tenderId: string, publicationDate: Date | null, rssContent = '') => ({ tenderId, title: `Llamado ${tenderId}`, rssContent, publicationDate })

test('select: inside the window, not enriched, not closed; newest first, undated first', () => {
  const closing = (text: string) => (text.includes('CERRADO') ? day(1) : null)
  const { selected, skippedClosed } = selectForEnrichment(
    [row('old', day(10)), row('done', day(1)), row('a', day(2)), row('b', day(1)), row('closed', day(1), 'CERRADO'), row('nodate', null)],
    new Set(['done']),
    day(3),
    NOW,
    closing
  )
  assert.deepEqual(selected.map((r) => r.tenderId), ['nodate', 'b', 'a'])
  assert.equal(skippedClosed, 1)
})

test('retry: succeeds on the third attempt with backoff 1×, 3×', async () => {
  const waits: number[] = []
  let n = 0
  const value = await withRetry(
    async () => {
      n++
      if (n < 3) throw new Error('timeout')
      return 'ok'
    },
    3,
    1000,
    async (ms) => {
      waits.push(ms)
    }
  )
  assert.equal(value, 'ok')
  assert.deepEqual(waits, [1000, 3000])
})

test('retry: rethrows the last error when every attempt fails', async () => {
  await assert.rejects(
    withRetry(async () => {
      throw new Error('ARCE caído')
    }, 2, 1, async () => {}),
    /ARCE caído/
  )
})

test('concurrency: never more than N at a time, every item once, stops when asked', async () => {
  let running = 0
  let peak = 0
  const seen: number[] = []
  const items = Array.from({ length: 10 }, (_, i) => i)
  const started = await forEachConcurrent(items, 4, async (i) => {
    running++
    peak = Math.max(peak, running)
    await new Promise((r) => setTimeout(r, 5))
    seen.push(i)
    running--
  })
  assert.equal(started, 10)
  assert.equal(peak, 4)
  assert.deepEqual([...seen].sort((a, b) => a - b), items)

  let done = 0
  const partial = await forEachConcurrent(items, 2, async () => {
    done++
  }, () => done >= 3)
  assert.ok(partial < 10)
})

test('log line', () => {
  assert.equal(
    enrichLogLine({ candidates: 83, downloaded: 82, withItems: 80, failed: 1, skippedClosed: 4, deferred: 0, detailPages: 120, detailFailed: 2, durationMs: 52_400 }),
    '[CRIBAL][ENRICH] nuevos=83 con_items=80 fallidos=1 duración=52s (bajados=82 omitidos_cerrados=4 pendientes=0 fichas=120 fichas_fallidas=2)'
  )
})
