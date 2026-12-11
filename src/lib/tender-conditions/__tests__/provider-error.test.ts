import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import type Anthropic from '@anthropic-ai/sdk'
import { extractConditions, failedRowUpdate, ProviderError, type ConditionsClient } from '../generate'
import { MAX_ATTEMPTS } from '../limits'
import { restoreMapping, planRemap } from '../remap'
import { classifyAiError, isProviderError, logAiError, needsAdmin, setCreditAlertSender } from '@/lib/ai/errors'
import { sixHourSlot } from '@/lib/email/admin-alert'

type Obj = Record<string, unknown>
type Params = Anthropic.MessageCreateParamsNonStreaming
const base = (): Obj => JSON.parse(readFileSync(join(__dirname, 'fixtures', 'respuesta-modelo.json'), 'utf8')) as Obj
const toolOf = (p: Params) => (p.tool_choice?.type === 'tool' ? p.tool_choice.name : '')

/** The real 400 of 11/12 (1390749): what the SDK throws. */
function creditError(): Error {
  const error = new Error(
    '400 {"type":"error","error":{"type":"invalid_request_error","message":"Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits."}}'
  ) as Error & { status: number }
  error.name = 'BadRequestError'
  error.status = 400
  return error
}

/** Answers every call with the fixture; the call to `failOn` throws `error`. */
function client(failOn: string, error: Error): ConditionsClient & { calls: string[] } {
  const calls: string[] = []
  const b = base()
  const answers: Record<string, unknown> = {
    registrar_condiciones: { overview: 'Compra de equipos de aire acondicionado.', particulars: [], evaluationCriteria: b.evaluationCriteria },
    report_quoting: { quoting: b.quoting, dates: b.dates },
    report_requirements: { requirements: b.requirements },
  }
  return {
    calls,
    messages: {
      create: async (params) => {
        const tool = toolOf(params)
        calls.push(tool)
        if (tool === failOn) throw error
        return {
          id: `msg_${calls.length}`,
          type: 'message',
          role: 'assistant',
          model: 'test',
          stop_reason: 'tool_use',
          stop_sequence: null,
          content: [{ type: 'tool_use', id: `tool_${calls.length}`, name: tool, input: answers[tool] }],
          usage: { input_tokens: 100, output_tokens: 10, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
        } as unknown as Anthropic.Message
      },
    },
  }
}

const CALL = { title: 'CD 126/2026', organismo: null, items: [] }
const DOCS = [{ name: 'pliego.pdf', url: 'u', text: 'texto del pliego', pages: null }]

test('classifier: provider failures (credit, auth, 429, 5xx/529, timeouts) vs a bad answer', () => {
  assert.equal(classifyAiError(creditError()).type, 'billing')
  assert.equal(classifyAiError(Object.assign(new Error('invalid x-api-key'), { status: 401 })).type, 'auth')
  assert.equal(classifyAiError(Object.assign(new Error('rate limited'), { status: 429 })).type, 'rate_limit')
  assert.equal(classifyAiError(Object.assign(new Error('Overloaded'), { status: 529 })).type, 'overloaded')
  assert.equal(classifyAiError(Object.assign(new Error('Request timed out.'), { name: 'APIConnectionTimeoutError' })).type, 'timeout')
  for (const t of ['billing', 'auth', 'rate_limit', 'overloaded', 'timeout'] as const) assert.equal(isProviderError(t), true)
  // A 400 for a malformed request, or an answer that does not parse, is not the provider's.
  assert.equal(isProviderError(classifyAiError(Object.assign(new Error('tools.0: invalid'), { status: 400 })).type), false)
  assert.equal(isProviderError('parse_error'), false)
  assert.equal(needsAdmin('billing'), true)
  assert.equal(needsAdmin('auth'), true)
  assert.equal(needsAdmin('overloaded'), false)
})

test('1390749: a credit failure in the requirements call fails the whole extraction (no READY without requirements)', async () => {
  const sent: string[] = []
  setCreditAlertSender(async (context) => {
    sent.push(context)
  })
  try {
    const c = client('report_requirements', creditError())
    await assert.rejects(extractConditions(CALL, DOCS, c), (error: unknown) => {
      assert.ok(error instanceof ProviderError)
      assert.equal(error.failure.type, 'billing')
      // The tokens of the calls that did answer still count.
      assert.equal(error.usage.inputTokens, 200)
      assert.match(error.message, /^proveedor de IA: servicio de IA sin crédito/)
      return true
    })
    assert.deepEqual(c.calls, ['registrar_condiciones', 'report_quoting', 'report_requirements'])
    // …and the admin is told (at most once every 6 h, guarded by the slot row).
    assert.deepEqual(sent, ['condiciones del llamado (report_requirements)'])
  } finally {
    setCreditAlertSender(null)
  }
})

test('a provider failure in the quoting call is not "forma de cotizar no extraída": it aborts too', async () => {
  setCreditAlertSender(async () => undefined)
  try {
    const overloaded = Object.assign(new Error('Overloaded'), { status: 529 })
    await assert.rejects(extractConditions(CALL, DOCS, client('report_quoting', overloaded)), ProviderError)
  } finally {
    setCreditAlertSender(null)
  }
})

test('the failed row keeps the previous version: never `data`; credit / auth use up the automatic attempts', () => {
  const spent = { inputTokens: 200, outputTokens: 20, cacheWriteTokens: 0, cacheReadTokens: 0 }
  const credit = failedRowUpdate('proveedor de IA: sin crédito', classifyAiError(creditError()), spent, { inputTokens: 1000, outputTokens: 100 })
  assert.equal(credit.status, 'FAILED')
  assert.ok(!('data' in credit))
  assert.ok(!('summaryMd' in credit))
  assert.equal(credit.attempts, MAX_ATTEMPTS) // no automatic retries until an admin fixes it
  assert.equal(credit.inputTokens, 1200)
  const outage = failedRowUpdate('proveedor de IA: no disponible', classifyAiError(Object.assign(new Error('x'), { status: 503 })), spent, {
    inputTokens: 0,
    outputTokens: 0,
  })
  assert.ok(!('attempts' in outage)) // the queue retries with backoff
  assert.ok(!('data' in outage))
})

test('logAiError alerts the admin only for credit / auth', async () => {
  const sent: string[] = []
  setCreditAlertSender(async (context, c) => {
    sent.push(`${context}:${c.type}`)
  })
  const original = console.error
  console.error = () => undefined
  try {
    logAiError('chat de pliego', creditError())
    logAiError('propuesta', Object.assign(new Error('Overloaded'), { status: 529 }))
    logAiError('mercado', Object.assign(new Error('bad key'), { status: 401 }))
  } finally {
    console.error = original
    setCreditAlertSender(null)
  }
  assert.deepEqual(sent, ['chat de pliego:billing', 'mercado:auth'])
  assert.equal(sixHourSlot(new Date('2026-12-11T13:59:00Z')), '2026-12-11T2')
  assert.equal(sixHourSlot(new Date('2026-12-11T05:59:00Z')), '2026-12-11T0')
})

test('restore-checks (1390749): marks left in "Ya no figuran" go back to the current requirements', () => {
  const current = [
    { key: 'inscripcion-en-rupe-en-estado-activo', title: 'Inscripción en RUPE en estado ACTIVO' },
    { key: 'visitas-opcionales', title: 'Visitas (Unidad Base L-V 8 a 13)' },
    { key: 'oferta-en-pdf-membretada-y-firmada', title: 'Oferta en PDF membretada y firmada' },
  ]
  const retired = [
    { key: 'inscripcion-rupe-activo', title: 'Inscripción en RUPE en estado activo' },
    { key: 'visitas-opcionales', title: 'Visitas (Unidad Base L-V 8 a 13)' },
    { key: 'certificado-bps', title: 'Certificado de BPS vigente' },
  ]
  const rows = [
    { id: 'aaaaaaaa-1', opportunityId: 'opp1', requirementKey: 'inscripcion-rupe-activo' },
    // The key was free again but the mark got a "~id" key in the bad run.
    { id: 'bbbbbbbb-1', opportunityId: 'opp1', requirementKey: 'visitas-opcionales~bbbbbbbb' },
    { id: 'cccccccc-1', opportunityId: 'opp1', requirementKey: 'certificado-bps' },
  ]
  const mapping = restoreMapping(rows.map((r) => r.requirementKey), retired, current)
  assert.deepEqual(Object.fromEntries(mapping), {
    'inscripcion-rupe-activo': 'inscripcion-en-rupe-en-estado-activo',
    'visitas-opcionales~bbbbbbbb': 'visitas-opcionales',
  })
  assert.deepEqual(planRemap(rows, mapping), [
    { id: 'aaaaaaaa-1', key: 'inscripcion-en-rupe-en-estado-activo' },
    { id: 'bbbbbbbb-1', key: 'visitas-opcionales' },
  ])
  // A requirement already marked keeps its row: the orphan is not moved onto it.
  const taken = [...rows, { id: 'dddddddd-1', opportunityId: 'opp1', requirementKey: 'visitas-opcionales' }]
  assert.ok(!planRemap(taken, mapping).some((p) => p.id === 'bbbbbbbb-1' && p.key === 'visitas-opcionales'))
})
