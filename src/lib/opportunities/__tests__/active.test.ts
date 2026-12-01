// Run with: npm test (ts-node + Node's built-in test runner).

import assert from 'node:assert/strict'
import test from 'node:test'
import { OpportunityStatus, type Opportunity, type Prisma } from '@prisma/client'
import {
  effectiveStatus,
  isOpportunityActive,
  activeOpportunityWhere,
  closedOpportunityWhere,
  dismissedOpportunityWhere,
} from '../active'

type Row = Pick<Opportunity, 'status' | 'closingDate'>

function opp(status: OpportunityStatus, closingDate: Date | null): Row {
  return { status, closingDate }
}

// "Now" = today 18:00 Montevideo (21:00Z). Closings are stored as the Montevideo
// wall time (UTC fields = the wall numbers).
const now = new Date(Date.UTC(2026, 10, 30, 21, 0, 0))
const pastClosing = new Date(Date.UTC(2026, 10, 30, 10, 0, 0)) // 10:00 → 13:00Z (past)
const futureClosing = new Date(Date.UTC(2026, 10, 30, 20, 0, 0)) // 20:00 → 23:00Z (future)

// --- effectiveStatus ------------------------------------------------------

test('an auto-closing status with a past closing is effectively CERRADA', () => {
  assert.equal(effectiveStatus(opp(OpportunityStatus.NUEVA, pastClosing), now), 'CERRADA')
  assert.equal(effectiveStatus(opp(OpportunityStatus.PROCESANDO, pastClosing), now), 'CERRADA')
  assert.equal(
    effectiveStatus(opp(OpportunityStatus.PENDIENTE_RESPUESTA, pastClosing), now),
    'CERRADA'
  )
})

test('OFERTADA never auto-closes (waiting for the result)', () => {
  assert.equal(effectiveStatus(opp(OpportunityStatus.OFERTADA, pastClosing), now), 'OFERTADA')
})

test('a future or null closing keeps the stored status', () => {
  assert.equal(effectiveStatus(opp(OpportunityStatus.PROCESANDO, futureClosing), now), 'PROCESANDO')
  assert.equal(effectiveStatus(opp(OpportunityStatus.NUEVA, null), now), 'NUEVA')
})

// --- isOpportunityActive --------------------------------------------------

test('reversal of 4b69e13: PROCESANDO past closing is NOT active anymore', () => {
  assert.equal(isOpportunityActive(opp(OpportunityStatus.PROCESANDO, pastClosing), now), false)
})

test('OFERTADA past closing stays active', () => {
  assert.equal(isOpportunityActive(opp(OpportunityStatus.OFERTADA, pastClosing), now), true)
})

test('NUEVA future/null active; DESESTIMADA/CERRADA never active', () => {
  assert.equal(isOpportunityActive(opp(OpportunityStatus.NUEVA, futureClosing), now), true)
  assert.equal(isOpportunityActive(opp(OpportunityStatus.NUEVA, null), now), true)
  assert.equal(isOpportunityActive(opp(OpportunityStatus.DESESTIMADA, null), now), false)
  assert.equal(isOpportunityActive(opp(OpportunityStatus.CERRADA, null), now), false)
})

// --- where ↔ predicate consistency + partition ----------------------------

// Minimal in-memory evaluator for the where shapes the builders produce.
function isInFilter(value: unknown): value is { in: OpportunityStatus[] } {
  return typeof value === 'object' && value !== null && Array.isArray((value as { in?: unknown }).in)
}
function isDateFilter(value: unknown): value is { gte?: Date; lt?: Date } {
  return typeof value === 'object' && value !== null && !(value instanceof Date)
}
function matchesWhere(where: Prisma.OpportunityWhereInput, row: Row): boolean {
  const w = where as Record<string, unknown>
  const or = w.OR
  if (Array.isArray(or) && !or.some((sub) => matchesWhere(sub as Prisma.OpportunityWhereInput, row))) {
    return false
  }
  if ('status' in w) {
    const s = w.status
    if (typeof s === 'string') {
      if (row.status !== s) return false
    } else if (isInFilter(s) && !s.in.includes(row.status)) {
      return false
    }
  }
  if ('closingDate' in w) {
    const c = w.closingDate
    if (c === null) {
      if (row.closingDate !== null) return false
    } else if (isDateFilter(c)) {
      if (row.closingDate === null) return false
      const ms = row.closingDate.getTime()
      if (c.gte !== undefined && ms < c.gte.getTime()) return false
      if (c.lt !== undefined && !(ms < c.lt.getTime())) return false
    }
  }
  return true
}

const fixture: { id: string; row: Row }[] = [
  { id: 'nueva-past', row: opp(OpportunityStatus.NUEVA, pastClosing) },
  { id: 'nueva-future', row: opp(OpportunityStatus.NUEVA, futureClosing) },
  { id: 'nueva-null', row: opp(OpportunityStatus.NUEVA, null) },
  { id: 'procesando-past', row: opp(OpportunityStatus.PROCESANDO, pastClosing) },
  { id: 'pendiente-future', row: opp(OpportunityStatus.PENDIENTE_RESPUESTA, futureClosing) },
  { id: 'ofertada-past', row: opp(OpportunityStatus.OFERTADA, pastClosing) },
  { id: 'cerrada-stored', row: opp(OpportunityStatus.CERRADA, null) },
  { id: 'desestimada', row: opp(OpportunityStatus.DESESTIMADA, null) },
]

test('each where-builder matches its in-memory predicate', () => {
  const activeWhere = activeOpportunityWhere(now)
  const closedWhere = closedOpportunityWhere(now)
  const dismissedWhere = dismissedOpportunityWhere()
  for (const { row } of fixture) {
    assert.equal(matchesWhere(activeWhere, row), isOpportunityActive(row, now))
    assert.equal(matchesWhere(closedWhere, row), effectiveStatus(row, now) === 'CERRADA')
    assert.equal(matchesWhere(dismissedWhere, row), row.status === OpportunityStatus.DESESTIMADA)
  }
})

test('activas + cerradas + desestimadas partition "todas" with no overlap', () => {
  const activeWhere = activeOpportunityWhere(now)
  const closedWhere = closedOpportunityWhere(now)
  const dismissedWhere = dismissedOpportunityWhere()
  for (const { id, row } of fixture) {
    const inTabs = [activeWhere, closedWhere, dismissedWhere].filter((w) => matchesWhere(w, row))
    assert.equal(inTabs.length, 1, `row ${id} must be in exactly one tab`)
  }
})
