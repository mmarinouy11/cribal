// Run with: npm test (ts-node + Node's built-in test runner).

import assert from 'node:assert/strict'
import test from 'node:test'
import { resolveClosingDate } from '../enricher'

const rssWithClosing = 'Objeto. Recepción de ofertas hasta: 26/11/2026 10:00hs | Publicado: 24/11/2026'
const rssWithoutClosing = 'ADQUISICIÓN ARTÍCULOS VARIOS, ver pliego adjunto'

test('enrichment keeps the RSS closing date when the detail page has none', () => {
  // Reduced post-close detail page → detailClosing null; the RSS still carries it.
  const resolved = resolveClosingDate(null, rssWithClosing, null)
  assert.ok(resolved !== null)
  assert.equal(resolved?.getUTCFullYear(), 2026)
  assert.equal(resolved?.getUTCMonth(), 10) // November
  assert.equal(resolved?.getUTCDate(), 26)
})

test('the detail closing date wins when present', () => {
  const detail = new Date(Date.UTC(2026, 11, 1, 12, 0, 0))
  assert.equal(resolveClosingDate(detail, rssWithClosing, null), detail)
})

test('a previously stored closing date is not overwritten with null', () => {
  const stored = new Date(Date.UTC(2026, 10, 20, 15, 0, 0))
  // No detail date and no RSS date → keep the stored one (never null it out).
  assert.equal(resolveClosingDate(null, rssWithoutClosing, stored), stored)
})

test('resolves to null only when every source is empty', () => {
  assert.equal(resolveClosingDate(null, rssWithoutClosing, null), null)
})
