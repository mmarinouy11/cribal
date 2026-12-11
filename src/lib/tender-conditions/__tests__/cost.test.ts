import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import type Anthropic from '@anthropic-ai/sdk'
import { extractConditions, generationCostUsd, tokensText, COST_WARNING_USD, type ConditionsClient } from '../generate'
import { dailySummaryText } from '../queue'
import { uncachedInput, usageCostUsd } from '@/lib/ai/pricing'

type Params = Anthropic.MessageCreateParamsNonStreaming
const base = (): Record<string, unknown> =>
  JSON.parse(readFileSync(join(__dirname, 'fixtures', 'respuesta-modelo.json'), 'utf8')) as Record<string, unknown>

/** 1373339's size: ~62k tokens of documents in the cached system prompt. */
const DOC_TOKENS = 62_000

/**
 * A fake API that caches like the real one: the first request writes the
 * prefix (tools + system); a request with the same prefix reads it.
 */
function cachingClient(): ConditionsClient & { prefixes: string[] } {
  const prefixes: string[] = []
  const b = base()
  const answers: Record<string, unknown> = {
    registrar_condiciones: { overview: 'Convenio marco de electrodomésticos.', particulars: 'no es una lista', evaluationCriteria: b.evaluationCriteria },
    report_particulars: { particulars: [] },
    report_quoting: { quoting: b.quoting, dates: b.dates },
    report_requirements: { requirements: b.requirements },
  }
  return {
    prefixes,
    messages: {
      create: async (p: Params) => {
        const prefix = JSON.stringify({ model: p.model, tools: p.tools, system: p.system })
        const hit = prefixes.includes(prefix)
        prefixes.push(prefix)
        const tool = p.tool_choice?.type === 'tool' ? p.tool_choice.name : ''
        const variable = 300 * p.messages.length
        return {
          id: `m${prefixes.length}`,
          type: 'message',
          role: 'assistant',
          model: 'test',
          stop_reason: 'tool_use',
          stop_sequence: null,
          content: [{ type: 'tool_use', id: `t${prefixes.length}`, name: tool, input: answers[tool] }],
          usage: {
            input_tokens: variable,
            output_tokens: 2500,
            cache_creation_input_tokens: hit ? 0 : DOC_TOKENS,
            cache_read_input_tokens: hit ? DOC_TOKENS : 0,
          },
        } as unknown as Anthropic.Message
      },
    },
  }
}

const LONG = [{ name: 'pliego_1373339.pdf', url: 'u', text: 'palabra '.repeat(3000), pages: null }]

test('1373339 expected run: every call (repairs included) shares one cached prefix; uncached ≈ only the variable turns', async () => {
  const warnings: string[] = []
  const original = console.warn
  console.warn = (...args: unknown[]) => void warnings.push(args.join(' '))
  try {
    const client = cachingClient()
    const { usage } = await extractConditions({ title: 'CM 7/2026', organismo: null, items: [] }, LONG, client)
    // summary, particulars repair, quoting, requirements: 4 calls, one prefix.
    assert.equal(client.prefixes.length, 4)
    assert.equal(new Set(client.prefixes).size, 1)
    assert.equal(usage.cacheWriteTokens, DOC_TOKENS)
    assert.equal(usage.cacheReadTokens, 3 * DOC_TOKENS)
    assert.ok(uncachedInput(usage) < 3000)
    assert.ok(!warnings.some((w) => w.includes('caché no leído')))
    // ~USD 0,44 instead of ~USD 0,90 at full price: under the 0,50 warning.
    const usd = generationCostUsd(usage)
    assert.ok(usd < COST_WARNING_USD, `cost ${usd}`)
    const uncached = generationCostUsd({ ...usage, cacheWriteTokens: 0, cacheReadTokens: 0 })
    assert.ok(uncached > 2 * usd - 0.15)
    assert.match(tokensText(usage), /^\d+\+10000 tokens \(\d+ sin caché, 62000 escritos en caché, 186000 leídos de caché\) ≈ USD 0,\d\d$/)
  } finally {
    console.warn = original
  }
})

test('a later call that does not read the cache is logged (the diagnosis of 1373339)', async () => {
  const warnings: string[] = []
  const original = console.warn
  console.warn = (...args: unknown[]) => void warnings.push(args.join(' '))
  try {
    const b = base()
    let n = 0
    const client: ConditionsClient = {
      messages: {
        create: async (p: Params) => {
          n++
          const tool = p.tool_choice?.type === 'tool' ? p.tool_choice.name : ''
          const input =
            tool === 'registrar_condiciones'
              ? { overview: 'x', particulars: [], evaluationCriteria: [] }
              : tool === 'report_quoting'
                ? { quoting: b.quoting, dates: b.dates }
                : { requirements: b.requirements }
          return {
            id: `m${n}`,
            type: 'message',
            role: 'assistant',
            model: 'test',
            stop_reason: 'tool_use',
            stop_sequence: null,
            content: [{ type: 'tool_use', id: `t${n}`, name: tool, input }],
            // No cache at all: every call pays the whole document.
            usage: { input_tokens: DOC_TOKENS, output_tokens: 100, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
          } as unknown as Anthropic.Message
        },
      },
    }
    await extractConditions({ title: 'x', organismo: null, items: [] }, [{ name: 'p.pdf', url: 'u', text: 'texto', pages: null }], client)
  } finally {
    console.warn = original
  }
  assert.ok(warnings.some((w) => w.includes('el documento no entró en caché')))
  assert.equal(warnings.filter((w) => w.includes('caché no leído en la llamada')).length, 2)
})

test('pricing: Sonnet 4.6 rates, cache writes 1.25x, reads 0.1x', () => {
  const u = { inputTokens: 1_100_000, outputTokens: 100_000, cacheWriteTokens: 0, cacheReadTokens: 1_000_000 }
  assert.equal(uncachedInput(u), 100_000)
  // 0.1M × 3 + 1M × 0.30 + 0.1M × 15
  assert.equal(usageCostUsd('claude-sonnet-4-6', u).toFixed(2), '2.10')
  assert.equal(usageCostUsd('claude-sonnet-4-6', { ...u, cacheReadTokens: 0, cacheWriteTokens: 1_000_000 }).toFixed(2), '5.55')
})

test('daily summary: tokens with their cache split and the cost in USD', () => {
  const cost = { usd: 0.44, inputTokens: 249_000, outputTokens: 10_000, cacheWriteTokens: 62_000, cacheReadTokens: 186_000 }
  const text = dailySummaryText(
    [
      { inputTokens: 249_000, outputTokens: 10_000, data: { ...base(), overview: 'x', documents: [], verification: { total: 0, verified: 0 }, cost } },
      { inputTokens: 100_000, outputTokens: 5_000, data: null },
    ],
    1
  )
  assert.equal(
    text,
    '2 generadas, 349000+15000 tokens (101000 sin caché, 62000 escritos en caché, 186000 leídos de caché), ≈ USD 0,82 (1 sin desglose de caché, estimadas a precio completo), 1 fallidas'
  )
})
