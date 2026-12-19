import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { conditionsSchema, type Citation } from '../schema'
import { storedConditions } from '../generate'
import { conditionsPromptText, keyDataFacts, type ArceKeyData } from '../view'
import { scheduleIn, textHasDate, visitView } from '../visit'
import { buildChecklist } from '@/lib/compliance/checklist'

const fixture = () => JSON.parse(readFileSync(join(__dirname, 'fixtures', 'respuesta-modelo.json'), 'utf8')) as Record<string, unknown>

const ARCE: ArceKeyData = {
  publicationDate: '05/12/2026',
  clarifications: null,
  prorrogas: null,
  closing: '2026-12-29T11:00',
  opening: '2026-12-29T11:00',
  electronic: true,
  contactName: null,
  contactEmail: null,
  contactPhone: null,
  pliegoUrl: null,
}

const cite = (quote: string): Citation => ({ document: 'pliego.pdf', page: 1, quote })

/** Datos clave's visit line for a siteVisit, after the stored-conditions pipeline (value checks included). */
function visitFact(value: string, quote: string) {
  const data = conditionsSchema.parse(fixture())
  data.dates.siteVisit = { value, citation: cite(quote) }
  const { stored } = storedConditions(data, [{ name: 'pliego.pdf', url: 'u', text: quote, pages: null }])
  return { fact: keyDataFacts(ARCE, stored).find((f) => f.key === 'visit'), stored }
}

test('a concrete future date: shown as a date, as before', () => {
  const { fact } = visitFact('2026-12-22T10:00', 'Se realizará una visita obligatoria el día 22/12/2026 a las 10:00 horas.')
  assert.equal(fact?.value, '22/12/2026 10:00')
  assert.equal(fact?.unverified, false)
})

test('a concrete past date: shown as a date, as before', () => {
  const { fact } = visitFact('2026-12-01T10:00', 'Visita obligatoria el 01/12/2026 a las 10:00 horas.')
  assert.equal(fact?.value, '01/12/2026 10:00')
  assert.equal(fact?.unverified, false)
})

test('a date that is not the one in its citation is still struck', () => {
  const { fact } = visitFact('2026-12-09', 'Visita obligatoria el 15/12/2026 a las 10:00 horas.')
  assert.equal(fact?.value, '09/12/2026')
  assert.equal(fact?.unverified, true)
})

test('a visit with no date: its text with the "Visita" label, never struck nor due', () => {
  const { fact, stored } = visitFact('2026-12-09', 'Las visitas se podrán realizar de lunes a viernes de 8 a 13')
  assert.equal(fact?.label, 'Visita')
  assert.equal(fact?.value, 'Las visitas se podrán realizar de lunes a viernes de 8 a 13')
  assert.equal(fact?.unverified, false)
  // Never a deadline: not in the checklist's next date, and the AI context gets the text.
  assert.ok(stored)
  const checklist = buildChecklist({ conditions: stored, checks: new Map(), proposalText: null, coverage: null, arceOpening: null, now: new Date(Date.UTC(2026, 11, 19, 12)) })
  assert.notEqual(checklist.nextDeadline?.label, 'Visita')
  assert.match(conditionsPromptText(stored), /Visita: Las visitas se podrán realizar de lunes a viernes de 8 a 13/)
})

test('other texts without a date: coordination, phone', () => {
  assert.deepEqual(visitView('2026-12-09', { ...cite('Coordinar con el Departamento de Compras'), valueVerified: false }), {
    kind: 'text',
    text: 'Coordinar con el Departamento de Compras',
  })
  assert.deepEqual(visitView('2026-12-09', { ...cite('Previa coordinación al tel. 4452 2345 int. 112'), valueVerified: false }), {
    kind: 'text',
    text: 'Previa coordinación al tel. 4452 2345 int. 112',
  })
})

test('a concrete date with a schedule: the date and the schedule', () => {
  const { fact } = visitFact('2026-12-22', 'La visita será el 22 de diciembre de 2026, de 9:00 a 12:00 hs, en la sede central.')
  assert.equal(fact?.value, '22/12/2026 · de 9:00 a 12:00 hs')
  assert.equal(fact?.unverified, false)
})

test('date and schedule detection', () => {
  assert.equal(textHasDate('de lunes a viernes de 8 a 13'), false)
  assert.equal(textHasDate('Coordinar al tel. 099 123 456'), false)
  assert.equal(textHasDate('el 22/12 a las 10'), true)
  assert.equal(textHasDate('el 22 de diciembre'), true)
  assert.equal(textHasDate('el día 22.12.2026'), true)
  assert.equal(textHasDate('a las 13.30 horas'), false)
  assert.equal(scheduleIn('Visitas de lunes a viernes de 8 a 13 en la sede'), 'de lunes a viernes de 8 a 13')
  assert.equal(scheduleIn('entre las 9 y las 12 horas'), 'entre las 9 y las 12 horas')
  assert.equal(scheduleIn('el 22/12/2026 a las 10:00 horas'), null)
})
