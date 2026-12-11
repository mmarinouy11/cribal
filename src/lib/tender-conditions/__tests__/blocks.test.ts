import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import type Anthropic from '@anthropic-ai/sdk'
import { normalizeParticularsInput, normalizeQuotingInput, normalizeSummaryInput, recoverJson } from '../normalize'
import { extractConditions, type ConditionsClient } from '../generate'
import { keyDataFacts, QUOTING_MISSING_TEXT } from '../view'
import { storedConditions } from '../generate'
import { validateQuoteAgainstConditions } from '@/lib/compliance/quote-validation'

// Production, 1373339 (Convenio Marco 7/2026), schema v3: the warnings
// "particulars: no es una lista (string), se toma como lista vacía" and
// "quoting: no es un objeto, todos sus campos quedan vacíos" left the
// convenio without currency / VAT / partial quoting and without particulars.

type Obj = Record<string, unknown>
const base = (): Obj => JSON.parse(readFileSync(join(__dirname, 'fixtures', 'respuesta-modelo.json'), 'utf8')) as Obj
const PARTICULARS = [
  { title: 'Zonas de entrega', detail: 'Montevideo e interior', citation: { document: 'pliego.pdf', page: 3, quote: 'en todo el territorio nacional' } },
]
const QUOTING = {
  currency: { value: 'UYU', citation: { document: 'pliego.pdf', page: 2, quote: 'en moneda nacional' } },
  vatBasis: { value: 'SIN_IVA', citation: { document: 'pliego.pdf', page: 2, quote: 'precios sin IVA' } },
  partialItemsAllowed: { value: true, citation: { document: 'pliego.pdf', page: 2, quote: 'se podrá cotizar uno o más ítems' } },
  maxPrice: null,
  priceAdjustment: null,
}

test('1373339: particulars and quoting sent as text are recovered (text around, single quotes, double encoding)', () => {
  const summary = normalizeSummaryInput({
    overview: 'Convenio marco para electrodomésticos.',
    particulars: `Las particularidades son: ${JSON.stringify(PARTICULARS)}`,
    evaluationCriteria: [],
  })
  assert.ok(summary.ok)
  if (summary.ok) {
    assert.equal(summary.data.particulars.length, 1)
    assert.equal(summary.diagnostics.state.particulars, 'ok')
    assert.match(summary.diagnostics.raw.particulars, /^Las particularidades son: \[/)
  }
  const quoting = normalizeQuotingInput({ quoting: JSON.stringify(JSON.stringify({ quoting: QUOTING })), dates: base().dates })
  assert.equal(quoting.diagnostics.state.quoting, 'ok')
  assert.equal(quoting.data.quoting.currency?.value, 'UYU')
  assert.equal(quoting.data.quoting.partialItemsAllowed?.value, true)
  assert.ok(quoting.warnings.some((w) => w === 'quoting: llegó como texto, se recuperó el objeto'))
  // Python-ish single quotes and literals.
  assert.deepEqual(recoverJson("{'value': 'UYU', 'ok': True, 'x': None}", 'object'), { value: 'UYU', ok: true, x: null })
})

test('1373339: unrecoverable blocks are "unusable", with their raw value for the log', () => {
  const summary = normalizeSummaryInput({ overview: 'Convenio marco.', particulars: 'Zonas de entrega: todo el país', evaluationCriteria: [] })
  assert.ok(summary.ok)
  if (summary.ok) {
    assert.equal(summary.diagnostics.state.particulars, 'unusable')
    assert.equal(summary.diagnostics.raw.particulars, 'Zonas de entrega: todo el país')
    assert.ok(summary.warnings.includes('particulars: no es una lista (string), se toma como lista vacía'))
  }
  const quoting = normalizeQuotingInput({ quoting: 'Moneda nacional, precios sin IVA', dates: {} })
  assert.equal(quoting.diagnostics.state.quoting, 'unusable')
  assert.equal(quoting.diagnostics.raw.quoting, 'Moneda nacional, precios sin IVA')
  assert.ok(quoting.warnings.includes('quoting: no es un objeto, todos sus campos quedan vacíos'))
  assert.equal(normalizeParticularsInput({ particulars: [] }).diagnostics.state.particulars, 'empty')
})

// --- the whole extraction, with a fake client ------------------------------------

type Params = Anthropic.MessageCreateParamsNonStreaming
const toolOf = (p: Params) => (p.tool_choice?.type === 'tool' ? p.tool_choice.name : '')

function fakeClient(script: Record<string, unknown[]>): ConditionsClient & { calls: string[] } {
  const calls: string[] = []
  return {
    calls,
    messages: {
      create: async (params) => {
        const tool = toolOf(params)
        calls.push(tool)
        const input = script[tool]?.shift()
        return {
          id: `msg_${calls.length}`,
          type: 'message',
          role: 'assistant',
          model: 'test',
          stop_reason: 'tool_use',
          stop_sequence: null,
          content: [{ type: 'tool_use', id: `tool_${calls.length}`, name: tool, input }],
          usage: { input_tokens: 10, output_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
        } as unknown as Anthropic.Message
      },
    },
  }
}

const CALL = { title: 'Convenio Marco 7/2026', organismo: null, items: [] }
/** A long pliego (> 1500 words): quoting and particulars are expected. */
const LONG_DOCS = [{ name: 'pliego.pdf', url: 'u', text: 'palabra '.repeat(2000), pages: null }]
const REQS = (base().requirements as unknown[]).slice(0, 2)

test('1373339 again: unusable quoting and particulars get one repair turn each with their own tool', async () => {
  const client = fakeClient({
    registrar_condiciones: [{ overview: 'Convenio marco para electrodomésticos.', particulars: 'todo el país', evaluationCriteria: [] }],
    report_particulars: [{ particulars: PARTICULARS }],
    report_quoting: [{ quoting: 'Moneda nacional, sin IVA', dates: {} }, { quoting: QUOTING, dates: {} }],
    report_requirements: [{ requirements: REQS }],
  })
  const r = await extractConditions(CALL, LONG_DOCS, client)
  assert.deepEqual(client.calls, [
    'registrar_condiciones',
    'report_particulars',
    'report_quoting',
    'report_quoting',
    'report_requirements',
  ])
  assert.equal(r.data.particulars?.length, 1)
  assert.equal(r.data.quoting.currency?.value, 'UYU')
  assert.equal(r.data.quoting.vatBasis?.value, 'SIN_IVA')
  assert.equal(r.data.quotingMissing, undefined)
  assert.equal(r.data.particularsMissing, undefined)
  assert.ok(r.warnings.some((w) => w.startsWith('cotización reparada tras')))
  assert.ok(r.warnings.some((w) => w.startsWith('particularidades reparadas tras')))
})

test('repairs that fail too: READY with visible "missing" flags, never silent empty blocks', async () => {
  const client = fakeClient({
    registrar_condiciones: [{ overview: 'Convenio marco.', particulars: 'todo el país', evaluationCriteria: [] }],
    report_particulars: [{ particulars: 'sigue siendo texto' }],
    report_quoting: [{ quoting: 'texto', dates: {} }, { quoting: 'otra vez texto', dates: {} }],
    report_requirements: [{ requirements: REQS }],
  })
  const r = await extractConditions(CALL, LONG_DOCS, client)
  assert.equal(r.data.quotingMissing, true)
  assert.equal(r.data.particularsMissing, true)
  assert.ok(r.warnings.includes('forma de cotizar no extraída'))
  assert.ok(r.warnings.includes('particularidades no extraídas'))
  // Shown: Datos clave says so, and the quote check says "sin datos del pliego".
  const { stored } = storedConditions(r.data, LONG_DOCS)
  const currency = keyDataFacts(
    { publicationDate: null, source: null, clarifications: null, prorrogas: null, actOpening: null, electronic: null, contactName: null, contactEmail: null, contactPhone: null, pliegoUrl: null },
    stored
  ).find((f) => f.key === 'currency')
  assert.equal(currency?.value, QUOTING_MISSING_TEXT)
  const v = validateQuoteAgainstConditions(stored.quoting, [], [], { quotingMissing: true })
  assert.match(v.issues[0].message, /^Sin datos del pliego sobre la forma de cotizar/)
})

test('a short document with no quoting / particulars is fine as it is (no repair)', async () => {
  const client = fakeClient({
    registrar_condiciones: [{ overview: 'Compra menor.', particulars: [], evaluationCriteria: [] }],
    report_quoting: [{ quoting: {}, dates: {} }],
    report_requirements: [{ requirements: REQS }],
  })
  const r = await extractConditions(CALL, [{ name: 'p.pdf', url: 'u', text: 'texto corto', pages: null }], client)
  assert.deepEqual(client.calls, ['registrar_condiciones', 'report_quoting', 'report_requirements'])
  assert.equal(r.data.quotingMissing, undefined)
})
