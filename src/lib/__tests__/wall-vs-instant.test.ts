// Run with: npm test (ts-node + Node's built-in test runner).
// Regression: ARCE dates are stored as Montevideo WALL time (UTC fields = wall
// numbers). They must be formatted from the UTC fields, never through the instant
// formatters (which render REAL instants in America/Montevideo and would show a
// wall value 3h early, or a date-only value one day early).

import assert from 'node:assert/strict'
import test from 'node:test'
import { formatClosingDateTime, formatWallDate } from '../dates'
import { formatDateDMY } from '../format'
import { formatClosingShort, closingCellLabel } from '../opportunities/closing-cell'
import { buildTimelineDays, type TimelineRow } from '../dashboard/build-timeline'
import { buildMorningHtml } from '../email/morning'

// A closing stored as 02/12/2026 10:00 Montevideo wall time.
const closing = new Date('2026-12-02T10:00:00.000Z')
// A date-only wall value (publication / adjudication date at 00:00Z).
const dateOnly = new Date('2026-11-24T00:00:00.000Z')
const now = new Date('2026-12-01T14:00:00.000Z') // martes 01/12 11:00 Montevideo

test('closing renders "02/12/2026 10:00" through the full-datetime paths', () => {
  // ficha "Cerró"/header, Fechas clave, Atención requerida, timeline popover, emails.
  assert.equal(formatClosingDateTime(closing), '02/12/2026 10:00')
})

test('list "Cierra" cell shows the right day + time (not 3h early)', () => {
  assert.equal(formatClosingShort(closing), 'Mié 02/12 10:00')
  const cell = closingCellLabel(closing, now)
  assert.equal(cell.kind, 'future')
  if (cell.kind === 'future') assert.equal(cell.primary, 'Mié 02/12 10:00')
})

test('timeline popover closingLabel is the wall datetime', () => {
  const rows: TimelineRow[] = [
    {
      id: 'opp1',
      title: 'Compra Directa 1/2026 - Objeto',
      organismo: 'Organismo X',
      description: null,
      objectDescription: 'Servicio de prueba',
      closingDate: closing,
      score: 7,
    },
  ]
  const days = buildTimelineDays(rows, new Map(), now)
  const dot = days.flatMap((d) => d.dots).find((d) => d.id === 'opp1')
  assert.ok(dot)
  assert.equal(dot?.closingLabel, '02/12/2026 10:00')
})

test('the morning e-mail shows the wall closing time ("Cierra hoy · 10:00")', () => {
  // 02/12 08:00 in Montevideo (11:00Z): the call closes today at 10:00 wall time.
  const now = new Date(Date.UTC(2026, 11, 2, 11, 0, 0))
  const html = buildMorningHtml(
    {
      recipient: 'a@x.uy',
      sections: [
        {
          companyId: 'c',
          companyName: 'Empresa',
          closings: [{ opportunityId: 'opp1', pedido: 'Servicio de prueba', ref: 'CD 1/2026 Organismo X', closingAt: closing, arceUrl: 'https://www.gub.uy/arce/id/1' }],
          gestiones: [],
          actaNotices: [],
        },
      ],
    },
    now
  )
  assert.ok(html.includes('Cierra hoy · 10:00'), 'wall closing time missing from the e-mail')
})

test('date-only wall value renders "24/11/2026" via formatWallDate', () => {
  // publicationDate, adjudication date, competitor lastSeen, timeline publication.
  assert.equal(formatWallDate(dateOnly), '24/11/2026')
})

test('the instant formatter would render the date-only wall value one day early', () => {
  // Guards against ever routing a wall date through the instant formatter again.
  assert.equal(formatDateDMY(dateOnly), '23/11/2026')
  assert.notEqual(formatDateDMY(dateOnly), formatWallDate(dateOnly))
})
