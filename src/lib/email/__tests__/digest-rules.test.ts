// Run with: npm test (ts-node + Node's built-in test runner).

import assert from 'node:assert/strict'
import test from 'node:test'
import {
  decisionLabel,
  decisionLabelFor,
  digestSendLogLine,
  digestSkipLogLine,
  shouldSendDigest,
  type DigestRuleInput,
} from '../digest-rules'

// Real instants in Montevideo (UTC-3); closings are stored as wall time (UTC fields = wall numbers).
const at = (iso: string) => new Date(`${iso}-03:00`)
const wall = (iso: string) => new Date(`${iso}:00Z`)
// Monday 14/12/2026 12:00, the criba.
const monday = at('2026-12-14T12:00')
const none = (now: Date = monday): DigestRuleInput => ({ relevant: 0, others: 0, niches: 0, gestiones: 0, results: 0, closings: [], now })

test('only other new tenders and niches → no e-mail', () => {
  assert.deepEqual(shouldSendDigest({ ...none(), others: 3, niches: 2 }), { send: false, reasons: [] })
})

test('one new relevant opportunity → sent', () => {
  assert.deepEqual(shouldSendDigest({ ...none(), relevant: 1 }), { send: true, reasons: ['relevant'] })
})

test('closings: within 2 business days send it ("mañana" counts), 3 business days do not', () => {
  assert.deepEqual(shouldSendDigest({ ...none(), closings: [wall('2026-12-15T12:00')] }).reasons, ['closing_soon']) // mañana
  assert.deepEqual(shouldSendDigest({ ...none(), closings: [wall('2026-12-16T12:00')] }).reasons, ['closing_soon']) // 2 hábiles
  assert.equal(shouldSendDigest({ ...none(), closings: [wall('2026-12-17T12:00')] }).send, false) // 3 hábiles
})

test('closings are counted in business days, not calendar days (weekends)', () => {
  const thursday = at('2026-12-17T12:00')
  const friday = at('2026-12-18T12:00')
  const wednesday = at('2026-12-16T12:00')
  // Thursday → Saturday: 2 calendar days, 1 business day (Friday).
  assert.equal(shouldSendDigest({ ...none(thursday), closings: [wall('2026-12-19T10:00')] }).send, true)
  // Friday → Tuesday: 4 calendar days, 2 business days (Monday, Tuesday).
  assert.equal(shouldSendDigest({ ...none(friday), closings: [wall('2026-12-22T10:00')] }).send, true)
  // Thursday → Monday: 4 calendar days, 2 business days.
  assert.equal(shouldSendDigest({ ...none(thursday), closings: [wall('2026-12-21T10:00')] }).send, true)
  // Wednesday → Monday: 5 calendar days, 3 business days (Thursday, Friday, Monday).
  assert.equal(shouldSendDigest({ ...none(wednesday), closings: [wall('2026-12-21T10:00')] }).send, false)
})

test('one result → sent; only gestiones → not', () => {
  assert.deepEqual(shouldSendDigest({ ...none(), results: 1 }), { send: true, reasons: ['results'] })
  assert.deepEqual(shouldSendDigest({ ...none(), gestiones: 4 }), { send: false, reasons: [] })
})

test('real 14/12, Malu panadería: 2 others + a closing in 2 business days + 1 niche → sent for closing_soon', () => {
  const malu = { ...none(), others: 2, niches: 1, closings: [wall('2026-12-16T11:00')] }
  assert.deepEqual(shouldSendDigest(malu), { send: true, reasons: ['closing_soon'] })
})

test('real 14/12, Visuar: 1 other + a closing tomorrow + 2 results → sent', () => {
  const visuar = { ...none(), others: 1, results: 2, closings: [wall('2026-12-15T10:00')] }
  assert.deepEqual(shouldSendDigest(visuar), { send: true, reasons: ['closing_soon', 'results'] })
})

test('logs and the mail:preview label', () => {
  const id = '5c956c23-aa85-4e03-aa04-7e9d92f0b752'
  const skip = { ...none(), others: 2, niches: 1, closings: [wall('2026-12-21T10:00')] }
  assert.equal(digestSkipLogLine(id, skip), '[digest] skip company=5c956c23 reason=no_trigger (otros=2, nichos=1, cierres>2d=1)')
  assert.equal(
    digestSendLogLine(id, { send: true, reasons: ['relevant', 'closing_soon'] }),
    '[digest] send company=5c956c23 triggers=relevant,closing_soon'
  )
  assert.equal(decisionLabel({ send: true, reasons: ['relevant', 'results'] }), 'sí (relevant, results)')
  assert.equal(decisionLabel({ send: false, reasons: [] }), 'no (sin disparadores)')
})

// MAIL1.3: "Enviar el resumen diario aunque no haya nada urgente".
test('always on with only other new tenders → sent (always_on)', () => {
  const decision = shouldSendDigest({ ...none(), others: 1, alwaysOn: true })
  assert.deepEqual(decision, { send: true, reasons: ['always_on'] })
  assert.equal(decisionLabel(decision), 'sí (always_on)')
})

test('always on with nothing in any section → not sent', () => {
  const empty = { ...none(), alwaysOn: true }
  assert.deepEqual(shouldSendDigest(empty), { send: false, reasons: [] })
  assert.equal(decisionLabelFor(shouldSendDigest(empty), empty), 'no (sin contenido)')
  assert.equal(digestSkipLogLine('5c956c23-aaaa', empty), '[digest] skip company=5c956c23 reason=empty (always_on sin contenido)')
})

test('always off (default) with only other new tenders → not sent (rule B unchanged)', () => {
  assert.deepEqual(shouldSendDigest({ ...none(), others: 1, alwaysOn: false }), { send: false, reasons: [] })
  assert.deepEqual(shouldSendDigest({ ...none(), others: 1 }), { send: false, reasons: [] })
})

test('always on: gestiones, niches or a far closing alone also send it; rule B reasons win when present', () => {
  assert.equal(shouldSendDigest({ ...none(), gestiones: 1, alwaysOn: true }).send, true)
  assert.equal(shouldSendDigest({ ...none(), niches: 1, alwaysOn: true }).send, true)
  assert.deepEqual(shouldSendDigest({ ...none(), closings: [wall('2026-12-17T12:00')], alwaysOn: true }).reasons, ['always_on'])
  assert.deepEqual(shouldSendDigest({ ...none(), relevant: 1, alwaysOn: true }).reasons, ['relevant'])
})
