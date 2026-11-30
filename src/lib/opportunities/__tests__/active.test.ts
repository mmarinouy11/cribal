// Run with: npm test (ts-node + Node's built-in test runner).

import assert from 'node:assert/strict'
import test from 'node:test'
import { OpportunityStatus, type Opportunity } from '@prisma/client'
import { isOpportunityActive, INACTIVE_STATUSES } from '../active'

function opp(status: OpportunityStatus, closingDate: Date | null): Pick<Opportunity, 'status' | 'closingDate'> {
  return { status, closingDate }
}

// "Now" = today 18:00 Montevideo (21:00Z). Closings are stored as the Montevideo
// wall time with UTC fields = the wall numbers.
const now = new Date(Date.UTC(2026, 10, 30, 21, 0, 0))
const closingToday10 = new Date(Date.UTC(2026, 10, 30, 10, 0, 0)) // 10:00 Montevideo → real 13:00Z (past)
const closingToday20 = new Date(Date.UTC(2026, 10, 30, 20, 0, 0)) // 20:00 Montevideo → real 23:00Z (future)

test('a NUEVA tender closing today 10:00, evaluated at 18:00, is NOT active', () => {
  assert.equal(isOpportunityActive(opp(OpportunityStatus.NUEVA, closingToday10), now), false)
})

test('a worked opportunity (OFERTADA) stays active after its closing passed', () => {
  // The user is preparing/offering it — it must stay visible until they archive it
  // or set a result, not vanish the moment the closing passes.
  assert.equal(isOpportunityActive(opp(OpportunityStatus.OFERTADA, closingToday10), now), true)
})

test('REVISANDO and CONTACTADA also stay active after closing', () => {
  assert.equal(isOpportunityActive(opp(OpportunityStatus.REVISANDO, closingToday10), now), true)
  assert.equal(isOpportunityActive(opp(OpportunityStatus.CONTACTADA, closingToday10), now), true)
})

test('a tender closing today 20:00, evaluated at 18:00, IS active', () => {
  assert.equal(isOpportunityActive(opp(OpportunityStatus.NUEVA, closingToday20), now), true)
})

test('a discarded opportunity is never active, even with a future closing', () => {
  assert.equal(isOpportunityActive(opp(OpportunityStatus.DESCARTADA, closingToday20), now), false)
})

test('an opportunity with no closing date stays active', () => {
  assert.equal(isOpportunityActive(opp(OpportunityStatus.NUEVA, null), now), true)
})

test('"Muy relevantes" counts only active opportunities with score >= 8', () => {
  const rows = [
    { ...opp(OpportunityStatus.NUEVA, null), score: 9 }, // active, >=8 ✓
    { ...opp(OpportunityStatus.NUEVA, closingToday10), score: 10 }, // expired ✗
    { ...opp(OpportunityStatus.DESCARTADA, null), score: 9 }, // discarded ✗
    { ...opp(OpportunityStatus.RELEVANTE, closingToday20), score: 7 }, // active but <8 ✗
    { ...opp(OpportunityStatus.RELEVANTE, closingToday20), score: 8 }, // active, >=8 ✓
  ]
  const count = rows.filter((o) => isOpportunityActive(o, now) && o.score >= 8).length
  assert.equal(count, 2)
})

test('the "activas" card count and the ?estado=activas list return the same set', () => {
  // Both the tablero card (activeOpportunityWhere) and the list (?estado=activas,
  // same helper) select active opportunities with the identical rule, so for this
  // fixture they return exactly NUEVA-open + the worked OFERTADA (NUEVA-expired and
  // DESCARTADA are excluded).
  const rows = [
    { id: 'nueva-expired', ...opp(OpportunityStatus.NUEVA, closingToday10) },
    { id: 'nueva-open', ...opp(OpportunityStatus.NUEVA, closingToday20) },
    { id: 'ofertada-expired', ...opp(OpportunityStatus.OFERTADA, closingToday10) },
    { id: 'descartada', ...opp(OpportunityStatus.DESCARTADA, null) },
  ]
  const active = rows.filter((r) => isOpportunityActive(r, now)).map((r) => r.id)
  assert.deepEqual(active.sort(), ['nueva-open', 'ofertada-expired'])
})

test('"Oportunidades recientes" excludes discarded/archived', () => {
  const rows = [
    opp(OpportunityStatus.NUEVA, null),
    opp(OpportunityStatus.DESCARTADA, null), // 1194/2026-style adjudicada
    opp(OpportunityStatus.ARCHIVADA, null),
    opp(OpportunityStatus.OFERTADA, null),
  ]
  const recientes = rows.filter((o) => !INACTIVE_STATUSES.includes(o.status))
  assert.equal(recientes.length, 2)
  assert.ok(recientes.every((o) => o.status !== OpportunityStatus.DESCARTADA))
})
