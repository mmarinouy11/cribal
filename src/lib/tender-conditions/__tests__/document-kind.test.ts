import assert from 'node:assert/strict'
import test from 'node:test'
import { documentKind, looksLikeOpeningRecord, openingFromRecord } from '../document-kind'
import { buildConditionsMessage } from '../prompt'
import { storedConditions } from '../generate'
import { storedConditionsSchema } from '../stored'
import { conditionsPromptText } from '../view'
import { quoteAppears } from '../verify'

// Production, 1389707: "aclar_llamado_1389707_1.pdf" was the opening record,
// with 4 bidders. The text below follows that record's wording.
const ACTA = `ACTA DE APERTURA ELECTRÓNICA
En el día de la fecha se procede a realizar la apertura de las ofertas recibidas para la Compra Directa N° 1389707, el 05/12/2026 a las 10:00 horas.
Oferente: CLIMA SUR S.A. RUT 214567890012
Oferente: FRIO TOTAL LTDA. RUT 217654320018
Oferente: AIRE NORTE S.R.L. RUT 213344550016
Oferente: TERMO SOLUCIONES S.A.S. RUT 219988770011
Se deja constancia de que las ofertas quedan disponibles en el sitio de Compras Estatales.`

test('kind by the real ARCE prefixes', () => {
  assert.equal(documentKind('pliego_1389707.pdf'), 'PLIEGO')
  assert.equal(documentKind('pedido_1389707.docx'), 'PEDIDO')
  assert.equal(documentKind('aclar_llamado_1389707_2.pdf'), 'ACLARACION')
  assert.equal(documentKind('acta_1389707.pdf'), 'ACTA_APERTURA')
  assert.equal(documentKind('Anexo II - Formulario.pdf'), 'ANEXO')
  assert.equal(documentKind('planilla.pdf'), 'OTRO')
})

test('1389707: an "aclaración" that is the opening record is ACTA_APERTURA', () => {
  assert.equal(looksLikeOpeningRecord(ACTA), true)
  assert.equal(documentKind('aclar_llamado_1389707_1.pdf', ACTA), 'ACTA_APERTURA')
  // A real clarification stays one; a pliego mentioning the opening act stays a pliego.
  assert.equal(documentKind('aclar_llamado_1389707_2.pdf', 'Se aclara que el plazo de entrega es de 30 días.'), 'ACLARACION')
  assert.equal(documentKind('pliego_1389707.pdf', 'El acto de apertura se realizará el 05/12/2026.'), 'PLIEGO')
  assert.equal(documentKind('documento.pdf', 'PLIEGO DE CONDICIONES PARTICULARES'), 'PLIEGO')
})

test('opening held: date, offers (distinct RUTs) and a literal citation', () => {
  const o = openingFromRecord({ name: 'aclar_llamado_1389707_1.pdf', text: ACTA, pages: null })
  assert.equal(o.date, '2026-12-05T10:00')
  assert.equal(o.offersCount, 4)
  assert.match(o.citation.quote, /^En el día de la fecha se procede a realizar la apertura de las ofertas/)
  assert.ok(o.citation.quote.length <= 300)
  assert.equal(quoteAppears(o.citation.quote, ACTA), true)
  assert.equal(openingFromRecord({ name: 'a.pdf', text: 'Se recibieron tres ofertas en el acto de apertura del 9 de diciembre de 2026.', pages: null }).offersCount, 3)
  assert.equal(openingFromRecord({ name: 'a.pdf', text: 'Se recibieron tres ofertas en el acto de apertura del 9 de diciembre de 2026.', pages: null }).date, '2026-12-09')
})

test('kinds reach the prompt, the stored data and the AI text; the opening is exposed, nothing else changes', () => {
  const docs = [
    { name: 'pliego_1389707.pdf', url: 'https://x/Pliegos/pliego_1389707.pdf', text: 'Pliego.', pages: null, kind: 'PLIEGO' as const },
    { name: 'aclar_llamado_1389707_1.pdf', url: 'https://x/aclar_llamado_1389707_1.pdf', text: ACTA, pages: null, kind: 'ACTA_APERTURA' as const },
  ]
  const message = buildConditionsMessage({ title: 'Aire acondicionado', organismo: null, items: [] }, docs)
  assert.match(message, /=== DOCUMENTO: aclar_llamado_1389707_1\.pdf ===\n\[Tipo: Acta de apertura — registra la apertura ya realizada/)
  assert.match(message, /=== DOCUMENTO: pliego_1389707\.pdf ===\n\[Tipo: Pliego\]/)
  const data = {
    summaryMd: 'Resumen.',
    requirements: [],
    quoting: { currency: null, vatBasis: null, partialItemsAllowed: null, maxPrice: null, priceAdjustment: null },
    dates: { siteVisit: null, questionsDeadline: null, opening: null, deliveryMaxDays: null, offerValidityDays: null },
    evaluationCriteria: [],
  }
  const { stored } = storedConditions(data, docs)
  assert.deepEqual(
    stored.documents.map((d) => d.kind),
    ['PLIEGO', 'ACTA_APERTURA']
  )
  assert.equal(stored.openingHeld?.offersCount, 4)
  assert.equal(storedConditionsSchema.safeParse(JSON.parse(JSON.stringify(stored))).success, true)
  assert.match(conditionsPromptText(stored), /Apertura ya realizada \(según aclar_llamado_1389707_1\.pdf\): 05\/12\/2026 10:00, 4 oferta\(s\)\./)
})
