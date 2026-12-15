// Run with: npm test (ts-node + Node's built-in test runner).

import assert from 'node:assert/strict'
import test from 'node:test'
import { cleanProposal, PLIEGO_KEYWORD_RULES, termDiff } from '../pliego-vocabulary'
import { parseRegenResponse, proposeKeywords, regenUserMessage, type RegenModelCall } from '../regen'

const TENARAI = {
  companyName: 'Tenarai',
  description: 'Desarrollo de software a medida y mantenimiento de sistemas',
  capabilities: ['Desarrollo de software'],
  relevantKeywords: ['desarrollo software', 'soluciones innovadoras'],
  excludedKeywords: [],
}

test('cleanProposal: dedupes accent/case-insensitively, drops long phrases and colliding exclusions', () => {
  const cleaned = cleanProposal({
    keywords: ['Desarrollo de software', 'desarrollo de Software', 'mantenimiento software', 'una frase de marketing demasiado larga para un pliego', 'licencias'],
    exclusions: ['software', 'licencias de antivirus', 'impresoras', 'Impresoras'],
  })
  assert.deepEqual(cleaned.keywords, ['Desarrollo de software', 'mantenimiento software', 'licencias'])
  // "software" is part of a keyword; "licencias de antivirus" contains a keyword.
  assert.deepEqual(cleaned.exclusions, ['impresoras'])
})

test('termDiff: kept / added / removed', () => {
  assert.deepEqual(termDiff(['pan', 'Panificados'], ['PAN', 'bizcochos']), { kept: ['PAN'], added: ['bizcochos'], removed: ['Panificados'] })
})

test('the rules ask for 40–60 short concrete terms and 10–15 exclusions', () => {
  assert.ok(PLIEGO_KEYWORD_RULES.includes('Entre 40 y 60 keywords cortas'))
  assert.ok(PLIEGO_KEYWORD_RULES.includes('Entre 10 y 15 términos'))
  assert.ok(regenUserMessage(TENARAI).includes('Keywords actuales (2): desarrollo software, soluciones innovadoras'))
})

test('parse: JSON with prose or trailing commas; nothing usable → null', () => {
  assert.deepEqual(parseRegenResponse('Listo: {"keywords":["pan","bizcochos",],"exclusions":["carne"]}'), { keywords: ['pan', 'bizcochos'], exclusions: ['carne'] })
  assert.equal(parseRegenResponse('{"keywords":[]}'), null)
  assert.equal(parseRegenResponse('no'), null)
})

test('proposeKeywords retries once and adds up the cost', async () => {
  let n = 0
  const call: RegenModelCall = async () => {
    n++
    const usage = { inputTokens: 1000, outputTokens: 500, cacheWriteTokens: 0, cacheReadTokens: 0 }
    return { text: n === 1 ? 'nada' : '{"keywords":["desarrollo software"],"exclusions":[]}', usage }
  }
  const result = await proposeKeywords(TENARAI, call)
  assert.equal(n, 2)
  assert.deepEqual(result.keywords, ['desarrollo software'])
  assert.equal(result.costUsd.toFixed(4), '0.0210') // 2 × (1000 × $3 + 500 × $15) / 1M
})
