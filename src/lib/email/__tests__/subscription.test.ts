// Run with: npm test (ts-node + Node's built-in test runner).

import assert from 'node:assert/strict'
import test from 'node:test'
import { buildTrialExpired, buildTrialReminder } from '../subscription'

const END = new Date('2026-12-11T15:00:00Z')

test('trial reminder: subject, date, what happens next, contact', () => {
  const email = buildTrialReminder({ organizationName: 'Tenarai', trialEndsAt: END, daysLeft: 7, courtesy: false })
  assert.equal(email.subject, 'Cribal · Te quedan 7 días de prueba')
  assert.ok(email.text.includes('Tu prueba de Cribal para Tenarai termina el 11 de diciembre de 2026 (en 7 días).'))
  assert.ok(email.text.includes('queda en solo lectura'))
  assert.ok(email.text.includes('/precios'))
  assert.ok(email.text.includes('soporte@cribal.uy'))
  assert.ok(email.html.includes('Ver planes'))
  assert.equal(buildTrialReminder({ organizationName: 'X', trialEndsAt: END, daysLeft: 1, courtesy: false }).subject, 'Cribal · Te queda 1 día de prueba')
})

test('courtesy accounts: same reminders with "período de cortesía" wording', () => {
  const email = buildTrialReminder({ organizationName: 'Visuar', trialEndsAt: END, daysLeft: 3, courtesy: true })
  assert.equal(email.subject, 'Cribal · Tu período de cortesía termina en 3 días')
  assert.ok(email.text.startsWith('Tu período de cortesía de Cribal para Visuar'))
  assert.ok(!email.text.includes('Tu prueba'))
})

test('expired notice: read-only explained, activation call to action', () => {
  const email = buildTrialExpired({ organizationName: 'Tenarai', courtesy: false })
  assert.equal(email.subject, 'Cribal · Tu prueba terminó')
  assert.ok(email.text.includes('Tu cuenta quedó en solo lectura'))
  assert.ok(email.text.includes('activá tu plan'))
  assert.equal(buildTrialExpired({ organizationName: 'X', courtesy: true }).subject, 'Cribal · Terminó tu período de cortesía')
})
