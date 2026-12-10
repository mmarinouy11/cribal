import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { conditionsSchema } from '../schema'
import { MAX_QUOTE_CHARS, normalizeConditionsInput, truncateQuote } from '../normalize'
import { quoteAppears } from '../verify'
import type Anthropic from '@anthropic-ai/sdk'
import { carriedTokens, extractConditions, ExtractionError, warningsText, type ConditionsClient } from '../generate'

// The shapes of the first real production run (12/2026): the zod errors that
// made 3 of 4 extractions FAILED, rebuilt on the sample answer.

type Obj = Record<string, unknown>
const base = (): Obj => JSON.parse(readFileSync(join(__dirname, 'fixtures', 'respuesta-modelo.json'), 'utf8')) as Obj
const reqs = (o: Obj) => o.requirements as Obj[]
const LONG =
  'El oferente deberá presentar junto con su oferta la constancia de inscripción en el Registro Único de Proveedores del Estado en estado ACTIVO, el certificado notarial de representación, la declaración jurada de no estar comprendido en las prohibiciones del artículo 46 del TOCAF y la constancia de visita al lugar emitida por el organismo contratante dentro del plazo establecido.'

function ok(input: unknown) {
  const r = normalizeConditionsInput(input)
  assert.equal(r.ok, true, r.ok ? '' : r.error)
  if (!r.ok) throw new Error('unreachable')
  assert.equal(conditionsSchema.safeParse(r.data).success, true)
  return r
}

test('1389707: requirements as a JSON string + dates.siteVisit { value: null } → READY', () => {
  const raw = base()
  raw.requirements = JSON.stringify(raw.requirements)
  ;(raw.dates as Obj).siteVisit = { value: null, citation: { document: 'pliego.pdf', page: 1, quote: 'no se prevé visita' } }
  const r = ok(raw)
  assert.equal(r.data.requirements.length, 4)
  assert.equal(r.data.dates.siteVisit, null)
  assert.ok(r.warnings.some((w) => w.startsWith('requirements: llegó como texto JSON')))
})

test('requirements as an unparseable string → [] with a warning, still READY', () => {
  const raw = base()
  raw.requirements = '[{"key": "rupe", ...'
  const r = ok(raw)
  assert.deepEqual(r.data.requirements, [])
  assert.ok(r.warnings.some((w) => w.includes('no es una lista')))
})

test('1373339 / 1390749: a quote over 300 characters is cut at a word boundary and still verifies', () => {
  const raw = base()
  reqs(raw)[2].citation = { document: 'pliego.pdf', page: 3, quote: LONG }
  reqs(raw)[0].citation = { document: 'pliego.pdf', page: 1, quote: LONG }
  const r = ok(raw)
  const quote = r.data.requirements[2].citation.quote
  assert.ok(quote.length <= MAX_QUOTE_CHARS)
  assert.ok(LONG.startsWith(quote))
  assert.ok(!quote.endsWith(' '))
  assert.equal(LONG[quote.length], ' ') // cut on a space, not mid-word
  assert.equal(quoteAppears(quote, `Texto previo. ${LONG} Texto siguiente.`), true)
  assert.equal(r.warnings.filter((w) => w.includes('cita recortada')).length, 2)
})

test('one invalid requirement / criterion is dropped, not the extraction', () => {
  const raw = base()
  reqs(raw)[1].category = 'INVENTADA'
  ;(raw.evaluationCriteria as Obj[]).push({ criterion: '', weight: null, citation: null })
  const r = ok(raw)
  assert.equal(r.data.requirements.length, 3)
  assert.ok(r.warnings.some((w) => w.startsWith('requirements.1 descartado: category')))
  assert.ok(r.warnings.some((w) => w.startsWith('evaluationCriteria.1 descartado')))
})

test('small fixes: bad key slug from the title, page "3" → 3, invalid dueAt → null', () => {
  const raw = base()
  reqs(raw)[0].key = 'Inscripción RUPE'
  ;(reqs(raw)[0].citation as Obj).page = '3'
  reqs(raw)[2].dueAt = '15 de diciembre'
  const r = ok(raw)
  assert.equal(r.data.requirements[0].key, 'inscripcion-rupe')
  assert.equal(r.data.requirements[0].citation.page, 3)
  assert.equal(r.data.requirements[2].dueAt, null)
})

test('FAILED only without a summary or with an unrecognisable root', () => {
  const noSummary = base()
  noSummary.summaryMd = '  '
  assert.equal(normalizeConditionsInput(noSummary).ok, false)
  assert.equal(normalizeConditionsInput('texto').ok, false)
  assert.equal(normalizeConditionsInput([1, 2]).ok, false)
  // Everything else broken but a summary → READY, empty sections.
  const r = ok({ summaryMd: 'Resumen', requirements: 7, quoting: 'x', dates: null })
  assert.deepEqual(r.data.requirements, [])
  assert.equal(r.data.quoting.currency, null)
  assert.deepEqual(r.data.evaluationCriteria, [])
  // The whole answer as a JSON string is read too.
  assert.equal(normalizeConditionsInput(JSON.stringify(base())).ok, true)
})

test('truncateQuote keeps short quotes and never exceeds the limit', () => {
  assert.equal(truncateQuote('  corta  '), 'corta')
  assert.equal(truncateQuote('x'.repeat(400)).length, 300)
})

// --- the repair turn, with a fake client -----------------------------------------


function fakeClient(inputs: unknown[]): ConditionsClient & { calls: Anthropic.MessageCreateParamsNonStreaming[] } {
  const calls: Anthropic.MessageCreateParamsNonStreaming[] = []
  return {
    calls,
    messages: {
      create: async (params) => {
        calls.push(params)
        const input = inputs[calls.length - 1]
        return {
          id: `msg_${calls.length}`,
          type: 'message',
          role: 'assistant',
          model: 'test',
          stop_reason: 'tool_use',
          stop_sequence: null,
          content: [{ type: 'tool_use', id: `tool_${calls.length}`, name: 'registrar_condiciones', input }],
          usage: { input_tokens: 1000 * calls.length, output_tokens: 100 * calls.length },
        } as unknown as Anthropic.Message
      },
    },
  }
}

const CALL = { title: 'Llamado', organismo: null, items: [] }
const DOCS = [{ name: 'pliego.pdf', url: 'https://x/pliego.pdf', text: 'texto', pages: null }]

test('extraction: a fixable answer is READY at once, with warnings', async () => {
  const raw = base()
  raw.requirements = JSON.stringify(raw.requirements)
  const client = fakeClient([raw])
  const r = await extractConditions(CALL, DOCS, client)
  assert.equal(client.calls.length, 1)
  assert.equal(r.data.requirements.length, 4)
  assert.match(warningsText(r.warnings) ?? '', /^warnings: requirements: llegó como texto JSON/)
  assert.equal(warningsText([]), null)
})

test('extraction: one repair turn with the errors; tokens of both calls are counted', async () => {
  const client = fakeClient([{ requirements: [] }, base()])
  const r = await extractConditions(CALL, DOCS, client)
  assert.equal(client.calls.length, 2)
  const repairTurn = client.calls[1].messages[2].content as Anthropic.ToolResultBlockParam[]
  assert.equal(repairTurn[0].tool_use_id, 'tool_1')
  assert.match(String(repairTurn[0].content), /summaryMd: falta el resumen/)
  assert.equal(r.inputTokens, 3000)
  assert.equal(r.outputTokens, 300)
  assert.match(r.warnings[0], /^reparada tras: summaryMd/)
})

test('extraction: still invalid after the repair → ExtractionError carrying every token spent', async () => {
  const client = fakeClient(['nada', { summaryMd: '' }])
  await assert.rejects(extractConditions(CALL, DOCS, client), (error: unknown) => {
    assert.ok(error instanceof ExtractionError)
    assert.equal(error.inputTokens, 3000)
    assert.equal(error.outputTokens, 300)
    assert.match(error.message, /también tras reparar/)
    return true
  })
})

test('tokens: retries of a FAILED / PENDING row add up; a new cycle after READY starts at zero', () => {
  assert.deepEqual(carriedTokens(null), { inputTokens: 0, outputTokens: 0 })
  assert.deepEqual(carriedTokens({ status: 'FAILED', inputTokens: 5302, outputTokens: 1843 }), { inputTokens: 5302, outputTokens: 1843 })
  assert.deepEqual(carriedTokens({ status: 'PENDING', inputTokens: null, outputTokens: null }), { inputTokens: 0, outputTokens: 0 })
  assert.deepEqual(carriedTokens({ status: 'READY', inputTokens: 5302, outputTokens: 1843 }), { inputTokens: 0, outputTokens: 0 })
})
