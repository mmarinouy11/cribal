// Run with: npm test (ts-node + Node's built-in test runner).

import assert from 'node:assert/strict'
import test from 'node:test'
import { resolveClosingDate, statusForResolution } from '../enricher'
import { adjudicationState } from '../arce-parser'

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

// --- Any resolution closes the opportunity (every procedure type) ---------------

const page = (body: string) => `<html><body><h2>Licitación Abreviada 10/2026 <span class="small">INTENDENCIA</span></h2><div>${body}</div></body></html>`

test('every ARCE resolution state is detected, for any procedure type', () => {
  const cases: [string, string][] = [
    ['Resolución: Adjudicada totalmente', 'Adjudicada totalmente'],
    ['Licitación Abreviada 10/2026 — Adjudicada parcialmente', 'Adjudicada parcialmente'],
    ['Concurso de Precios 4/2026 adjudicado totalmente', 'Adjudicada totalmente'],
    ['Ítems adjudicados: 3', 'Adjudicada'],
    ['Proveedor adjudicado: ACME S.A.', 'Adjudicada'],
    ['El llamado fue declarado desierto', 'Desierta'],
    ['Resolución: Desierta', 'Desierta'],
    ['Estado de la compra: Desierta', 'Desierta'],
    ['La compra quedó desierta por falta de oferentes', 'Desierta'],
    ['Se deja sin efecto el procedimiento. Dejado sin efecto', 'Sin efecto'],
    ['Resolución: Sin efecto', 'Sin efecto'],
    ['Todas las ofertas fueron rechazadas', 'Ofertas rechazadas'],
    ['Resolución: Rechazada', 'Rechazada'],
    ['Estado: Anulado', 'Anulada'],
    ['Llamado revocado por resolución', 'Revocada'],
    ['Licitación cancelada', 'Cancelada'],
  ]
  for (const [text, expected] of cases) {
    assert.equal(adjudicationState(page(text)), expected, text)
  }
})

test('an open call is not a resolution', () => {
  assert.equal(adjudicationState(page('Recepción de ofertas hasta: 20/12/2026 10:00hs. Pliego de condiciones.')), null)
  assert.equal(adjudicationState(page('Objeto: suministro de etiquetas. Apertura electrónica.')), null)
})

test('a resolution closes only untriaged opportunities, whatever the procedure type', () => {
  assert.equal(statusForResolution('Adjudicada parcialmente', 'NUEVA'), 'CERRADA')
  assert.equal(statusForResolution('Desierta', 'NUEVA'), 'CERRADA')
  assert.equal(statusForResolution('Sin efecto', 'NUEVA'), 'CERRADA')
  assert.equal(statusForResolution('Adjudicada', 'PROCESANDO'), null) // the user's decision stays
  assert.equal(statusForResolution(null, 'NUEVA'), null)
})
