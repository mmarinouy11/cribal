import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { conditionsSchema } from '../schema'
import { conditionsPromptText } from '../view'
import { storedConditions } from '../generate'
import {
  dateInQuote,
  numberInQuote,
  numbersIn,
  spanishNumber,
  textNumbersInQuote,
  trustedValue,
  verifyValues,
} from '../value-check'

// Production, 1389707: dates.siteVisit.value = "2026-12-09" cited with a
// sentence that exists in the pliego (verified=true) but has no date at all.
const REAL_QUOTE_1389707 =
  'Los oferentes deberán realizar una visita obligatoria in situ a los locales donde se instalarán (y/o desinstalarán) los equipos por los que decidan cotizar, coordinando previamente'

test('1389707: the site-visit date is not in its quote → valueVerified=false', () => {
  assert.equal(dateInQuote('2026-12-09', REAL_QUOTE_1389707), false)
  const data = conditionsSchema.parse(
    JSON.parse(readFileSync(join(__dirname, 'fixtures', 'respuesta-modelo.json'), 'utf8'))
  )
  data.dates.siteVisit = { value: '2026-12-09', citation: { document: 'pliego.pdf', page: 2, quote: REAL_QUOTE_1389707 } }
  const failed = verifyValues(data)
  assert.equal(failed, 1)
  assert.equal(data.dates.siteVisit?.citation.valueVerified, false)
  assert.equal(trustedValue(data.dates.siteVisit), null)
  // The sample's own dates are in their quotes.
  assert.equal(data.dates.opening?.citation.valueVerified, true)
  assert.equal(data.dates.deliveryMaxDays?.citation.valueVerified, true)
})

test('dates in the formats pliegos use, with and without the time', () => {
  assert.equal(dateInQuote('2026-12-09', 'el día 09/12/2026'), true)
  assert.equal(dateInQuote('2026-12-09', 'el día 9/12/26'), true)
  assert.equal(dateInQuote('2026-12-09', 'el 9-12-2026'), true)
  assert.equal(dateInQuote('2026-12-09', 'el 9 de diciembre de 2026'), true)
  assert.equal(dateInQuote('2026-12-09', 'el miércoles 9 de Diciembre'), true)
  assert.equal(dateInQuote('2026-09-09', 'el 9 de setiembre'), true)
  assert.equal(dateInQuote('2026-12-09', 'el 19/12/2026'), false)
  assert.equal(dateInQuote('2026-12-09', 'el 09/11/2026'), false)
  assert.equal(dateInQuote('2026-12-15T10:00', 'el día 15/12/2026 a las 10:00 horas'), true)
  assert.equal(dateInQuote('2026-12-15T10:00', 'el día 15/12/2026 a las 10 hs.'), true)
  assert.equal(dateInQuote('2026-12-15T10:30', 'el día 15/12/2026 a las 10.30'), true)
  assert.equal(dateInQuote('2026-12-15T10:00', 'el día 15/12/2026'), false) // time not in the quote
})

test('numbers with or without separators, in digits or words', () => {
  assert.deepEqual(numbersIn('$ 1.250.000,50 y 30 días'), [1250000.5, 30])
  assert.equal(numberInQuote(30, 'plazo de entrega: 30 días corridos'), true)
  assert.equal(numberInQuote(30, 'treinta (30) días'), true)
  assert.equal(numberInQuote(60, 'mantener la oferta sesenta días'), true)
  assert.equal(numberInQuote(365, 'trescientos sesenta y cinco días'), true)
  assert.equal(numberInQuote(45, 'plazo de entrega: 30 días'), false)
  assert.equal(spanishNumber(16), 'dieciseis')
  assert.equal(spanishNumber(100), 'cien')
  assert.equal(spanishNumber(120), 'ciento veinte')
  assert.equal(textNumbersInQuote('$ 1.200.000 IVA incluido', 'tope de $1.200.000 (IVA incluido)'), true)
  assert.equal(textNumbersInQuote('$ 1.200.000', 'tope de $ 1 200 000'), true)
  assert.equal(textNumbersInQuote('$ 1.500.000', 'tope de $1.200.000'), false)
  assert.equal(textNumbersInQuote('No se establece', 'no se establece precio máximo'), null)
})

test('unverified values are kept, flagged in the stored data and left out of the AI prompt text', () => {
  const data = conditionsSchema.parse(
    JSON.parse(readFileSync(join(__dirname, 'fixtures', 'respuesta-modelo.json'), 'utf8'))
  )
  data.dates.siteVisit = { value: '2026-12-09', citation: { document: 'pliego.pdf', page: 2, quote: REAL_QUOTE_1389707 } }
  const docs = [{ name: 'pliego.pdf', url: 'https://x/pliego.pdf', text: REAL_QUOTE_1389707, pages: null }]
  const { stored, verification } = storedConditions(data, docs)
  assert.equal(verification.valueMismatches, 1)
  assert.equal(stored.dates.siteVisit?.value, '2026-12-09')
  const text = conditionsPromptText(stored)
  assert.doesNotMatch(text, /09\/12\/2026/)
  // AJUSTES1: the quote has no date at all, so the visit is its text (never the invented date).
  assert.match(text, /Visita: Los oferentes deberán realizar una visita obligatoria in situ/)
})
