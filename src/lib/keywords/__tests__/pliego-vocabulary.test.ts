// Run with: npm test (ts-node + Node's built-in test runner).

import assert from 'node:assert/strict'
import test from 'node:test'
import { applyKeywordSuggestions, cleanProposal, PLIEGO_KEYWORD_RULES, suggestKeywordChanges, termDiff } from '../pliego-vocabulary'
import { ambiguousEntry } from '../ambiguous'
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

test('ambiguous one-word keywords: replaced by a phrase or dropped; phrases are fine', () => {
  const cleaned = cleanProposal({
    keywords: ['marcos', 'sobres', 'pasteles', 'agujas', 'lana', 'pinturas', 'blocks', 'rollers', 'pileta', 'pintura acrílica', 'bizcochos'],
    exclusions: [],
  })
  assert.deepEqual(cleaned.keywords, [
    'marcos para cuadros',
    'sobres de papel',
    'tortas y pasteles',
    'agujas de tejer',
    'lana para tejer',
    'pintura acrílica',
    'blocks de dibujo',
    'bizcochos',
  ])
  assert.equal(ambiguousEntry('agujas de tejer'), null)
  assert.deepEqual(ambiguousEntry('Marcos'), { word: 'marco', replacement: 'marcos para cuadros' })
  assert.ok(PLIEGO_KEYWORD_RULES.includes('"pintura acrílica"'))
})

test('suggestions: never drop a current keyword unless ambiguous; then suggest its replacement', () => {
  const current = { keywords: ['pan', 'marcos', 'pileta', 'servicio de catering'], exclusions: ['carne'] }
  const suggestions = suggestKeywordChanges(current, { keywords: ['pan', 'bizcochos'], exclusions: ['carne', 'pescado'] })
  assert.deepEqual(suggestions.add, ['bizcochos', 'marcos para cuadros'])
  assert.deepEqual(suggestions.remove, [
    { term: 'marcos', replacement: 'marcos para cuadros' },
    { term: 'pileta', replacement: null },
  ])
  assert.deepEqual(suggestions.addExclusions, ['pescado'])
  // "servicio de catering" was not proposed but stays: the user wrote it.
  const next = applyKeywordSuggestions(current, { add: ['bizcochos'], remove: ['marcos'], addExclusions: ['pescado', 'pan rallado'] })
  assert.deepEqual(next.keywords, ['pan', 'pileta', 'servicio de catering', 'bizcochos'])
  // "pan rallado" collides with the keyword "pan".
  assert.deepEqual(next.exclusions, ['carne', 'pescado'])
})
