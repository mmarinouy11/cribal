// Run with: npm test (ts-node + Node's built-in test runner).

import assert from 'node:assert/strict'
import test from 'node:test'
import {
  fichaOpenState,
  showUrgency,
  receptionSuffix,
  fichaClosedBannerText,
  shouldDemotePrimaryCta,
} from '../ficha-closing'

// "now" = today 19:00 Montevideo (22:00Z). Closings stored as the Montevideo wall
// time (UTC fields = wall numbers).
const now = new Date(Date.UTC(2026, 10, 30, 22, 0, 0))
const closed13 = new Date(Date.UTC(2026, 10, 30, 13, 0, 0)) // 13:00 Montevideo → past at 19:00
const open20 = new Date(Date.UTC(2026, 10, 30, 20, 0, 0)) // 20:00 Montevideo → future at 19:00

test('closing 13:00 evaluated at 19:00 → "Llamado cerrado", no urgency, "Cerrado"', () => {
  assert.equal(fichaOpenState(true, closed13, now), 'cerrado')
  assert.equal(showUrgency(closed13, now), false)
  assert.equal(receptionSuffix(closed13, 0, now), 'Cerrado')
})

test('closing 20:00 evaluated at 19:00 → "Llamado abierto", closes today → "Cierra hoy"', () => {
  assert.equal(fichaOpenState(true, open20, now), 'abierto')
  assert.equal(showUrgency(open20, now), true)
  // Closes today (never "0 día(s) hábil(es)").
  assert.equal(receptionSuffix(open20, 0, now), 'Cierra hoy')
})

test('null closing → unchanged (open, no urgency, no suffix)', () => {
  assert.equal(fichaOpenState(true, null, now), 'abierto')
  assert.equal(showUrgency(null, now), false)
  assert.equal(receptionSuffix(null, null, now), '')
})

test('a stage-gate adjudication still wins over the closing-based badge', () => {
  assert.equal(fichaOpenState(false, open20, now), 'adjudicacion')
  assert.equal(fichaOpenState(false, closed13, now), 'adjudicacion')
})

test('closed ficha shows a banner with the formatted closing date', () => {
  const text = fichaClosedBannerText('cerrado', '30/11/2026 13:00')
  assert.ok(text !== null)
  assert.ok(text?.includes('Este llamado cerró el 30/11/2026 13:00'))
  assert.ok(text?.includes('Ya no se pueden presentar ofertas'))
})

test('adjudicacion ficha shows the award banner variant', () => {
  const text = fichaClosedBannerText('adjudicacion', null)
  assert.ok(text?.includes('adjudicado/cerrado en ARCE'))
})

test('open ficha shows no banner', () => {
  assert.equal(fichaClosedBannerText('abierto', '30/11/2026 13:00'), null)
})

test('the primary CTA is demoted only when the ficha is closed/adjudicated', () => {
  assert.equal(shouldDemotePrimaryCta('cerrado'), true)
  assert.equal(shouldDemotePrimaryCta('adjudicacion'), true)
  assert.equal(shouldDemotePrimaryCta('abierto'), false)
})
