import assert from 'node:assert/strict'
import test from 'node:test'
import { escapeInnerQuotes, normalizeRequirementsInput, normalizeSummaryInput, recoverJson } from '../normalize'
import { categoryFromTitle } from '../requirements'
import { warningLine, warningsText } from '../generate'

// 1373339 (Convenio Marco 7/2026), 11/12: "particulars" and "evaluationCriteria"
// arrived as text — an almost valid JSON array whose citations carry the
// pliego's own quotes unescaped — and were lost ("no es una lista (string)").
const CRITERIA_RAW =
  '[{"criterion": "Cumplimiento de las especificaciones técnicas", "weight": null, "citation": {"document": "pliego_1373339.pdf", "page": 14, ' +
  '"quote": "Se verificará que los bienes ofertados cumplan con lo establecido (ver Parte II. "Especificaciones Técnicas") Se considerará que la oferta no cumple cuando"}}, ' +
  '{"criterion": "Califica si VC ≤ Mediana × 1,20", "weight": null, "citation": {"document": "pliego_1373339.pdf", "page": 15, "quote": "Calificarán las ofertas cuyo VC sea menor o igual a la Mediana por 1,20"}}]'
const PARTICULARS_RAW =
  '[{"title": "Zonas de entrega", "detail": "Montevideo e interior, según el organismo que compre.", "citation": {"document": "pliego_1373339.pdf", "page": 3, ' +
  '"quote": "Las entregas se realizarán en las zonas que indique cada "Organismo comprador" en su orden de compra"}},]'

test('1373339: an almost valid array (unescaped quotes inside a citation, trailing comma) is recovered, not dropped', () => {
  assert.throws(() => JSON.parse(CRITERIA_RAW))
  const criteria = recoverJson(CRITERIA_RAW, 'array') as { citation: { quote: string } }[]
  assert.equal(criteria.length, 2)
  assert.equal(
    criteria[0].citation.quote,
    'Se verificará que los bienes ofertados cumplan con lo establecido (ver Parte II. "Especificaciones Técnicas") Se considerará que la oferta no cumple cuando'
  )
  // Through the block normalisation: the lists are kept, with a warning (not "no es una lista").
  const summary = normalizeSummaryInput({ overview: 'Convenio marco de electrodomésticos.', particulars: PARTICULARS_RAW, evaluationCriteria: CRITERIA_RAW })
  assert.ok(summary.ok)
  if (!summary.ok) return
  assert.equal(summary.data.evaluationCriteria.length, 2)
  assert.equal(summary.data.particulars.length, 1)
  assert.match(summary.data.particulars[0].citation.quote, /cada "Organismo comprador" en su orden/)
  assert.equal(summary.diagnostics.state.particulars, 'ok')
  assert.equal(summary.diagnostics.state.evaluationCriteria, 'ok')
  assert.ok(!summary.warnings.some((w) => w.includes('no es una lista')))
})

test('escapeInnerQuotes: only quotes that cannot close a string are escaped', () => {
  assert.equal(escapeInnerQuotes('{"a": "x "y" z", "b": "ok"}'), '{"a": "x \\"y\\" z", "b": "ok"}')
  assert.equal(escapeInnerQuotes('{"a": "ya \\"escapada\\""}'), '{"a": "ya \\"escapada\\""}')
  assert.equal(escapeInnerQuotes('["a", "b"]'), '["a", "b"]')
})

test('1373339: a handling value in "category" ("DATA") is used as the handling; unknown categories → OTRO, never dropped', () => {
  const cite = { document: 'pliego_1373339.pdf', page: 2, quote: 'Indicar el número de cuenta bancaria' }
  const r = normalizeRequirementsInput({
    requirements: [
      { key: 'cuenta-bancaria', title: 'Número de cuenta bancaria', category: 'DATA', mandatory: true, exclusionary: false, dueAt: null, citation: cite },
      { key: 'visita', title: 'Visita al local', category: 'INSPECCION', mandatory: false, exclusionary: false, dueAt: null, citation: cite },
      { key: 'ficha', title: 'Ficha técnica', category: 'técnico', mandatory: true, exclusionary: false, dueAt: null, citation: cite },
    ],
  })
  assert.equal(r.requirements.length, 3)
  const [cuenta, visita, ficha] = r.requirements
  assert.equal(cuenta.handling, 'DATA')
  assert.equal(cuenta.category, 'OTRO')
  assert.equal(visita.category, 'OTRO')
  assert.equal(ficha.category, 'TECNICO')
  assert.ok(r.warnings.some((w) => w.startsWith('requirements.0.category: "DATA" es un tratamiento')))
  assert.ok(r.warnings.includes('requirements.1.category: "INSPECCION" desconocida, se usa OTRO'))
  assert.ok(!r.warnings.some((w) => w.includes('descartado')))
})

test('categoryFromTitle', () => {
  assert.equal(categoryFromTitle('Constancia de RUPE'), 'ADMINISTRATIVO')
  assert.equal(categoryFromTitle('Certificado de calidad del fabricante'), 'DOCUMENTO')
  assert.equal(categoryFromTitle('Garantía de mantenimiento de oferta'), 'GARANTIA')
  assert.equal(categoryFromTitle('Cotizar en pesos uruguayos sin impuestos'), 'COTIZACION')
  assert.equal(categoryFromTitle('Número de cuenta bancaria'), 'OTRO')
})

test('warnings are one line each, even when zod lists an enum with "|"', () => {
  const zod = "requirements.19 descartado: category: Invalid enum value. Expected 'DOCUMENTO' | 'GARANTIA' | 'VISITA', received 'DATA'"
  assert.equal(
    warningLine(zod),
    "requirements.19 descartado: category: Invalid enum value. Expected 'DOCUMENTO' / 'GARANTIA' / 'VISITA', received 'DATA'"
  )
  const stored = warningsText([zod, 'cotización reparada'])
  // The backfill splits the stored list on " | ": exactly the two warnings.
  assert.equal(stored?.slice('warnings:'.length).split(' | ').length, 2)
})
