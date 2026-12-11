import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { conditionsSchema } from '../schema'
import {
  firstBalancedArray,
  MAX_QUOTE_CHARS,
  normalizeConditionsInput,
  normalizeRequirementsInput,
  recoverJsonArray,
  requirementsExpected,
  truncateQuote,
} from '../normalize'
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
  assert.ok(r.warnings.some((w) => w.startsWith('requirements: llegó como texto, se recuperó la lista (4)')))
})

test('requirements as a truncated string → what can be repaired is validated; an incomplete element is dropped, still READY', () => {
  const raw = base()
  raw.requirements = '[{"key": "rupe", ...'
  const r = ok(raw)
  assert.deepEqual(r.data.requirements, [])
  assert.ok(r.warnings.some((w) => w.includes('se recuperó la lista')))
  assert.ok(r.warnings.some((w) => w.startsWith('requirements.0 descartado')))
  // Text that is not JSON at all still says so.
  const prose = base()
  prose.requirements = 'Inscripción en RUPE y certificado de BPS'
  assert.ok(ok(prose).warnings.some((w) => w.includes('no es una lista')))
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

test('one invalid requirement / criterion is dropped, not the extraction (an unknown category is OTRO, not invalid)', () => {
  const raw = base()
  reqs(raw)[1].category = 'INVENTADA'
  reqs(raw)[2].citation = null
  ;(raw.evaluationCriteria as Obj[]).push({ criterion: '', weight: null, citation: null })
  const r = ok(raw)
  assert.equal(r.data.requirements.length, 3)
  assert.equal(r.data.requirements[1].category, 'OTRO')
  assert.ok(r.warnings.includes('requirements.1.category: "INVENTADA" desconocida, se usa OTRO'))
  assert.ok(r.warnings.some((w) => w.startsWith('requirements.2 descartado: citation')))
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


type Params = Anthropic.MessageCreateParamsNonStreaming
const toolOf = (p: Params) => (p.tool_choice?.type === 'tool' ? p.tool_choice.name : '')

/** Answers each call from a script keyed by the forced tool; records the calls. */
function fakeClient(script: {
  main: unknown[]
  reqs: unknown[]
  quoting?: unknown[]
  particulars?: unknown[]
}): ConditionsClient & { calls: Params[] } {
  const calls: Params[] = []
  const left: Record<string, unknown[]> = {
    registrar_condiciones: [...script.main],
    report_requirements: [...script.reqs],
    report_quoting: [...(script.quoting ?? [])],
    report_particulars: [...(script.particulars ?? [])],
  }
  return {
    calls,
    messages: {
      create: async (params) => {
        calls.push(params)
        const tool = toolOf(params)
        // The quoting call answers with the fixture's quoting / dates unless scripted.
        const input = left[tool].length ? left[tool].shift() : tool === 'report_quoting' ? quotingPart() : undefined
        return {
          id: `msg_${calls.length}`,
          type: 'message',
          role: 'assistant',
          model: 'test',
          stop_reason: 'tool_use',
          stop_sequence: null,
          content: [{ type: 'tool_use', id: `tool_${calls.length}`, name: tool, input }],
          usage: { input_tokens: 1000, output_tokens: 100, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
        } as unknown as Anthropic.Message
      },
    },
  }
}

const CALL = { title: 'Llamado', organismo: null, items: [] }
const DOCS = [{ name: 'pliego.pdf', url: 'https://x/pliego.pdf', text: 'texto', pages: null }]
const quotingPart = (): Obj => {
  const b = base()
  return { quoting: b.quoting, dates: b.dates }
}
const mainPart = (): Obj => {
  const b = base()
  delete b.requirements
  delete b.quoting
  delete b.dates
  return { ...b, particulars: [] }
}
const reqList = () => reqs(base())
/** What production returned for 1389707 / 1390749: not JSON at all. */
const NOT_JSON = 'Requisitos: 1) Inscripción en RUPE; 2) Garantía de mantenimiento de oferta; 3) Visita obligatoria.'

test('extraction: three calls (conditions, quoting, requirements) over the same cached context', async () => {
  const client = fakeClient({ main: [mainPart()], reqs: [{ requirements: reqList() }] })
  const r = await extractConditions(CALL, DOCS, client)
  assert.deepEqual(client.calls.map(toolOf), ['registrar_condiciones', 'report_quoting', 'report_requirements'])
  // Same tools and system in both: the documents are cached once and read by the second call.
  assert.deepEqual(client.calls[0].tools, client.calls[1].tools)
  assert.deepEqual(client.calls[0].tools, client.calls[2].tools)
  assert.deepEqual(client.calls[0].system, client.calls[2].system)
  const system = client.calls[0].system as Anthropic.TextBlockParam[]
  assert.deepEqual(system[1].cache_control, { type: 'ephemeral' })
  assert.match(system[1].text, /=== DOCUMENTO: pliego\.pdf ===/)
  assert.equal(r.data.requirements.length, 4)
  assert.equal(r.data.requirementsMissing, undefined)
  assert.equal(r.usage.inputTokens, 3000)
  assert.equal(r.usage.outputTokens, 300)
})

test('requirements as text that is not JSON → repair turn with report_requirements → full array', async () => {
  const client = fakeClient({ main: [mainPart()], reqs: [{ requirements: NOT_JSON }, { requirements: reqList() }] })
  const r = await extractConditions(CALL, DOCS, client)
  assert.deepEqual(client.calls.map(toolOf), ['registrar_condiciones', 'report_quoting', 'report_requirements', 'report_requirements'])
  const repair = client.calls[3].messages[2].content as Anthropic.ToolResultBlockParam[]
  assert.equal(repair[0].tool_use_id, 'tool_3')
  assert.match(String(repair[0].content), /no llegó como un array JSON/)
  assert.equal(r.data.requirements.length, 4)
  assert.ok(r.warnings.some((w) => w.startsWith('requisitos reparados')))
  assert.equal(r.usage.inputTokens, 4000)
})

test('requirements still unusable after the repair → READY with requirementsMissing and a visible warning', async () => {
  const client = fakeClient({ main: [mainPart()], reqs: [{ requirements: NOT_JSON }, { requirements: NOT_JSON }] })
  const r = await extractConditions(CALL, DOCS, client)
  assert.deepEqual(r.data.requirements, [])
  assert.equal(r.data.requirementsMissing, true)
  assert.ok(r.warnings.includes('requisitos no extraídos'))
  assert.match(warningsText(r.warnings) ?? '', /requisitos no extraídos/)
})

test('an empty list is repaired when the summary talks about requirements; accepted when it does not', async () => {
  const mentions = mainPart()
  mentions.summaryMd = 'Se exige inscripción en RUPE y garantía de mantenimiento de oferta.'
  const withMention = fakeClient({ main: [mentions], reqs: [{ requirements: [] }, { requirements: reqList() }] })
  const r1 = await extractConditions(CALL, DOCS, withMention)
  assert.equal(withMention.calls.length, 4)
  assert.equal(r1.data.requirements.length, 4)
  const plain = mainPart()
  plain.summaryMd = 'Compra de papel.'
  const quiet = fakeClient({ main: [plain], reqs: [{ requirements: [] }] })
  const r2 = await extractConditions(CALL, DOCS, quiet)
  assert.equal(quiet.calls.length, 3)
  assert.deepEqual(r2.data.requirements, [])
  assert.equal(r2.data.requirementsMissing, undefined)
})

test('recovering a list sent as text: JSON with text around, double escapes, single quotes', () => {
  assert.equal(recoverJsonArray(`Acá van: ${JSON.stringify(reqList())} (fin)`)?.length, 4)
  assert.equal(recoverJsonArray(JSON.stringify(JSON.stringify(reqList())))?.length, 4)
  assert.equal(recoverJsonArray(JSON.stringify(reqList()).replace(/"/g, '\\"'))?.length, 4)
  assert.deepEqual(recoverJsonArray("[{'a': 'x', 'b': True}]"), [{ a: 'x', b: true }])
  assert.equal(recoverJsonArray(NOT_JSON), null)
  assert.equal(firstBalancedArray('x [1, "]", [2]] y'), '[1, "]", [2]]')
  const n = normalizeRequirementsInput({ requirements: NOT_JSON })
  assert.equal(n.unusable, true)
  assert.equal(n.rawSample, NOT_JSON)
  assert.equal(requirementsExpected('Se exige garantía de mantenimiento.', 10), true)
  assert.equal(requirementsExpected('Compra de papel.', 10), false)
  assert.equal(requirementsExpected('Compra de papel.', 5000), true)
})

test('extraction: the conditions call is repaired once; still invalid → ExtractionError with every token', async () => {
  const ok = fakeClient({ main: [{ quoting: null }, mainPart()], reqs: [{ requirements: reqList() }] })
  const r = await extractConditions(CALL, DOCS, ok)
  assert.equal(ok.calls.length, 4)
  assert.match(r.warnings[0], /^reparada tras: overview: falta el resumen/)
  const bad = fakeClient({ main: ['nada', { summaryMd: '' }], reqs: [] })
  await assert.rejects(extractConditions(CALL, DOCS, bad), (error: unknown) => {
    assert.ok(error instanceof ExtractionError)
    assert.equal(error.usage.inputTokens, 2000)
    assert.equal(error.usage.outputTokens, 200)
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
