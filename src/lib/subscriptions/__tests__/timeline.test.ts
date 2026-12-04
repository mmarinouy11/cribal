// Run with: npm test (ts-node + Node's built-in test runner).
//
// A whole trial, day by day at the job's 09:00 Montevideo run, applying the same
// pure decisions as subscriptions/lifecycle-job.ts.

import assert from 'node:assert/strict'
import test from 'node:test'
import {
  dueReminder,
  expiryPatch,
  getAccessLevel,
  initialSubscription,
  isTrialDue,
  reminderSentPatch,
  type SubscriptionFacts,
} from '../rules'

const DAY = 24 * 60 * 60 * 1000
const SIGNUP = new Date('2026-12-04T15:30:00Z') // 12:30 Montevideo
const jobRun = (day: number) => new Date(Date.UTC(2026, 11, 4 + day, 12, 0, 0)) // 09:00 Montevideo

function simulate(start: SubscriptionFacts, days: number, hadRelevant: boolean) {
  let sub = { ...start }
  const events: string[] = []
  for (let d = 1; d <= days; d++) {
    const now = jobRun(d)
    if (sub.status !== 'TRIALING') break
    if (isTrialDue(sub, now)) {
      const patch = expiryPatch(sub, hadRelevant, now)
      events.push(patch.status === 'EXPIRED' ? `d${d}:expired` : `d${d}:extended`)
      sub = { ...sub, ...patch }
      continue
    }
    const reminder = dueReminder(sub, now)
    if (reminder) {
      events.push(`d${d}:r${reminder}`)
      sub = { ...sub, ...reminderSentPatch(reminder, sub, now) }
    }
  }
  return { sub, events }
}

function fresh(plan: 'EMPRESA' | 'SOCIO', courtesy = false): SubscriptionFacts {
  return {
    ...initialSubscription(plan, SIGNUP),
    trialExtendedAt: null,
    activatedAt: null,
    courtesy,
    reminder7SentAt: null,
    reminder3SentAt: null,
    reminder1SentAt: null,
    expiredNoticeSentAt: null,
  }
}

test('EMPRESA with results: reminders 7/3/1, then read-only', () => {
  const { sub, events } = simulate(fresh('EMPRESA'), 20, true)
  assert.deepEqual(events, ['d7:r7', 'd11:r3', 'd13:r1', 'd15:expired'])
  assert.equal(getAccessLevel(sub, jobRun(15)), 'READ_ONLY')
  // Full access until the exact trial end (12:30 Montevideo, day 14).
  assert.equal(getAccessLevel(fresh('EMPRESA'), new Date(SIGNUP.getTime() + 14 * DAY - 1)), 'FULL')
})

test('EMPRESA without results: one 7-day extension (reminders again), then expiry', () => {
  const { events } = simulate(fresh('EMPRESA'), 30, false)
  assert.deepEqual(events, ['d7:r7', 'd11:r3', 'd13:r1', 'd15:extended', 'd16:r7', 'd19:r3', 'd21:r1', 'd22:expired'])
})

test('courtesy accounts never extend; SOCIO never extends', () => {
  assert.ok(simulate(fresh('EMPRESA', true), 20, false).events.includes('d15:expired'))
  const socio = simulate(fresh('SOCIO'), 40, false).events
  assert.deepEqual(socio, ['d23:r7', 'd27:r3', 'd29:r1', 'd31:expired'])
})
