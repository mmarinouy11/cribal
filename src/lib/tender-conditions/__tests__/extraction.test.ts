// Run with: npm test (ts-node + Node's built-in test runner).

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { extractDocumentLinks, sourceHash } from '../documents'
import { buildConditionsMessage, CONDITIONS_SYSTEM } from '../prompt'
import { conditionsSchema } from '../schema'
import { normalizeForQuote, quoteAppears, verifyCitations } from '../verify'
import { storedConditions } from '../generate'
import {
  conditionsPanelMode,
  conditionsPromptText,
  formatWallIso,
  groupRequirements,
  readStoredConditions,
  wallIsoToDate,
} from '../view'
import { conditionsBlock } from '@/lib/market/summary-prompt'

const fixture = (name: string) => readFileSync(join(__dirname, 'fixtures', name), 'utf8')
const pliego = fixture('pliego-muestra.txt')
const answer: unknown = JSON.parse(fixture('respuesta-modelo.json'))

test('document links of a detail page: every document, the /Pliegos/ ones first, once each', () => {
  const html = `
    <link href="/css/app.css" rel="stylesheet">
    <a href="/consultas/Anexos/1389707/anexo%20tecnico.docx">Anexo técnico</a>
    <a href="https://www.comprasestatales.gub.uy/Pliegos/pliego_1389707.pdf?v=2">Pliego</a>
    <a href="/Aclaraciones/aclaracion-1.pdf">Aclaración Nº 1</a>
    <a href="/Pliegos/pliego_1389707.pdf?v=2">Pliego (otra vez)</a>
    <a href="/consultas/detalle/id/1389707">Ver llamado</a>
    <a href="/Pliegos/planos.zip">Planos</a>`
  assert.deepEqual(extractDocumentLinks(html), [
    { name: 'pliego_1389707.pdf', url: 'https://www.comprasestatales.gub.uy/Pliegos/pliego_1389707.pdf?v=2' },
    { name: 'planos.zip', url: 'https://www.comprasestatales.gub.uy/Pliegos/planos.zip' },
    { name: 'anexo tecnico.docx', url: 'https://www.comprasestatales.gub.uy/consultas/Anexos/1389707/anexo%20tecnico.docx' },
    { name: 'aclaracion-1.pdf', url: 'https://www.comprasestatales.gub.uy/Aclaraciones/aclaracion-1.pdf' },
  ])
  assert.deepEqual(extractDocumentLinks(null), [])
})

test('the source hash changes with a new annex or an edited text, not with the order', () => {
  const a = { name: 'pliego.pdf', url: 'u1', text: 'texto' }
  const b = { name: 'anexo.pdf', url: 'u2', text: 'anexo' }
  assert.equal(sourceHash([a, b]), sourceHash([b, a]))
  assert.notEqual(sourceHash([a]), sourceHash([a, b]))
  assert.notEqual(sourceHash([a]), sourceHash([{ ...a, text: 'texto con aclaración' }]))
})

test('zod: the model answer validates; unknown fields are null, bad enums and long quotes fail', () => {
  const parsed = conditionsSchema.safeParse(answer)
  assert.ok(parsed.success, parsed.success ? '' : JSON.stringify(parsed.error.issues))
  assert.equal(parsed.data.quoting.maxPrice, null)
  const bad = JSON.parse(JSON.stringify(answer)) as { requirements: { category: string; citation: { quote: string } }[] }
  bad.requirements[0].category = 'CUALQUIERA'
  assert.equal(conditionsSchema.safeParse(bad).success, false)
  const long = JSON.parse(JSON.stringify(answer)) as { requirements: { citation: { quote: string } }[] }
  long.requirements[0].citation.quote = 'x'.repeat(301)
  assert.equal(conditionsSchema.safeParse(long).success, false)
})

test('quotes are found despite case, accents, spacing and line breaks; invented ones are not', () => {
  assert.equal(normalizeForQuote('  Única  GARANTÍA\n“oferta”  '), 'unica garantia "oferta"')
  assert.ok(quoteAppears('LA NO PRESENTACION DEL FOLLETO TECNICO de los equipos ofertados será causal de rechazo', pliego))
  assert.ok(quoteAppears('deberán estar inscriptos en el Registro Único … en estado ACTIVO', pliego))
  assert.ok(!quoteAppears('El oferente deberá contar con certificación ISO 9001 vigente', pliego))
})

test('sample pliego: every citation checked by code — 12 of 13 verified, the invented one is kept unverified', () => {
  const data = conditionsSchema.parse(answer)
  const { stored, verification } = storedConditions(data, [{ name: 'pliego.pdf', url: 'u', text: pliego, pages: null }])
  assert.deepEqual(verification, { total: 13, verified: 12, approx: 0, valueMismatches: 0 })
  const iso = stored.requirements.find((r) => r.key === 'certificado-iso-9001')
  assert.equal(iso?.citation.verified, false) // the data stays, flagged
  assert.equal(stored.dates.opening?.citation.verified, true) // "PLIEGO.PDF": document names are case-insensitive
  // A citation of a document that was not read is never verified.
  const other = conditionsSchema.parse(answer)
  assert.equal(verifyCitations(other, new Map([['otro.pdf', pliego]])).verified, 0)
  // What is stored reads back.
  assert.equal(readStoredConditions(JSON.parse(JSON.stringify(stored)))?.verification.verified, 12)
  assert.equal(readStoredConditions({ summaryMd: 'x' }), null)
})

test('dates are Montevideo wall time in UTC fields (project convention)', () => {
  assert.equal(wallIsoToDate('2026-12-21T11:00')?.toISOString(), '2026-12-21T11:00:00.000Z')
  assert.equal(formatWallIso('2026-12-21T11:00'), '21/12/2026 11:00')
  assert.equal(formatWallIso('2026-12-15'), '15/12/2026')
  assert.equal(wallIsoToDate('21/12/2026'), null)
})

test('prompt: objective only, literal citations, nulls; documents with page marks within a budget', () => {
  assert.match(CONDITIONS_SYSTEM, /Todo dato desconocido va null; nunca inventes/)
  assert.match(CONDITIONS_SYSTEM, /No evalúes a ninguna empresa/)
  assert.match(CONDITIONS_SYSTEM, /fragmento LITERAL copiado del documento, corto \(máximo 300 caracteres\)/)
  const message = buildConditionsMessage(
    { title: 'CD 126/2026', organismo: 'Policía Caminera', items: [] },
    [
      { name: 'pliego.pdf', url: 'u1', text: 'uno dos', pages: ['página uno', 'página dos'] },
      { name: 'anexo.docx', url: 'u2', text: 'x'.repeat(50), pages: null },
      { name: 'planos.zip', url: 'u3', text: 'y', pages: null },
    ],
    60
  )
  assert.match(message, /=== DOCUMENTO: pliego\.pdf ===\n\[Página 1\]\npágina uno\n\[Página 2\]\npágina dos/)
  assert.match(message, /=== DOCUMENTO: anexo\.docx ===\nx+\n\[… documento recortado por longitud …\]/)
  assert.match(message, /=== DOCUMENTO: planos\.zip ===\n\[… no incluido por longitud …\]/)
})

test('readable views: requirements by category (exclusionary first) and the prompt text for consumers', () => {
  const data = conditionsSchema.parse(answer)
  assert.deepEqual(
    groupRequirements(data.requirements).map((g) => [g.category, g.items.map((r) => r.key)]),
    [
      ['DOCUMENTO', ['folleto-tecnico']],
      ['VISITA', ['visita-lugar']],
      ['NORMA', ['certificado-iso-9001']],
      ['ADMINISTRATIVO', ['inscripcion-rupe']],
    ]
  )
  const { stored } = storedConditions(data, [{ name: 'pliego.pdf', url: 'u', text: pliego, pages: null }])
  const text = conditionsPromptText(stored)
  assert.match(text, /- Moneda: Pesos uruguayos\n- IVA: Precio e IVA por separado\n- Cotización parcial: permitida/)
  assert.match(text, /- Apertura: 21\/12\/2026 11:00/)
  assert.match(text, /- Folleto técnico de los equipos \(excluyente, obligatorio\)/)
})

test('panel mode: ready / generating (keeps previous) / no documents / failed / none', () => {
  assert.deepEqual(conditionsPanelMode(null), { kind: 'none' })
  assert.deepEqual(conditionsPanelMode({ status: 'READY', hasConditions: true }), { kind: 'ready' })
  assert.deepEqual(conditionsPanelMode({ status: 'PENDING', hasConditions: false }), { kind: 'generating', hasPrevious: false })
  assert.deepEqual(conditionsPanelMode({ status: 'RUNNING', hasConditions: true }), { kind: 'generating', hasPrevious: true })
  assert.deepEqual(conditionsPanelMode({ status: 'NO_DOCUMENTS', hasConditions: false }), { kind: 'no-documents' })
  assert.deepEqual(conditionsPanelMode({ status: 'FAILED', hasConditions: true }), { kind: 'failed', hasPrevious: true })
})

test('AI consumers: the shared conditions text replaces the old analysis block', () => {
  assert.equal(conditionsBlock('Resumen:\nx'), 'Resumen:\nx')
  assert.match(conditionsBlock(null), /No hay análisis del pliego/)
})
