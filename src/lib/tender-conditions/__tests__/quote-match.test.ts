import assert from 'node:assert/strict'
import test from 'node:test'
import { conditionsSchema } from '../schema'
import { checkQuote, closestFragment, normalizeForQuote, quoteAppears, verifyCitations, type UnverifiedCitation } from '../verify'
import { verifyValues, type ValueMismatch } from '../value-check'

// Production, 1390749 (CD 126): 9 of 18 citations verified although the
// quotes read as literal — the extracted PDF text differs in form.

test('line-break hyphenation: "instala-\\nción" matches "instalación"', () => {
  assert.equal(quoteAppears('incluyendo la instalación completa', 'incluyendo la instala-\nción completa'), true)
  assert.equal(quoteAppears('la instalación de los equipos', 'la instala-\n   ción de los equipos'), true)
})

test('N°, Nº, N.º, No., Nro. before a number are the same', () => {
  const doc = 'Compra Directa Nº 126/2026 y Licitación N.º 4/2026, Resolución No. 15'
  assert.equal(quoteAppears('Compra Directa N° 126/2026', doc), true)
  assert.equal(quoteAppears('Licitación Nro. 4/2026', doc), true)
  assert.equal(quoteAppears('Resolución Nº 15', doc), true)
  assert.equal(normalizeForQuote('No. 15'), normalizeForQuote('N° 15'))
  assert.equal(quoteAppears('No se aceptarán', 'no se aceptarán ofertas'), true) // "No" as a word stays a word
})

test('typographic quotes, ligatures, non-breaking spaces, soft hyphens', () => {
  assert.equal(quoteAppears('el "Pliego de Condiciones"', 'el “Pliego de Condiciones”'), true)
  assert.equal(quoteAppears("la oferta 'firmada'", 'la oferta ‘firmada’'), true)
  assert.equal(quoteAppears('certificado oficial de calificación', 'certiﬁcado oﬁcial de caliﬁcación'), true)
  assert.equal(quoteAppears('60 días hábiles', '60 días hábiles'), true)
  assert.equal(quoteAppears('mantenimiento', 'manteni­miento'), true)
})

test('bullets and numbering at line start are not part of the text', () => {
  const doc = `REQUISITOS:
• Inscripción en RUPE en estado ACTIVO.
- Oferta en PDF membretada y firmada.
a) Constancia de visita.
3.2. Garantía de mantenimiento de oferta.
IV) Declaración jurada.`
  assert.equal(quoteAppears('REQUISITOS: Inscripción en RUPE en estado ACTIVO. Oferta en PDF membretada y firmada.', doc), true)
  assert.equal(quoteAppears('Constancia de visita. Garantía de mantenimiento de oferta. Declaración jurada.', doc), true)
})

test('approximate match (≥ 0.9): "Cita aproximada"; below it, the closest fragment for the log', () => {
  const doc =
    'Las cotizaciones se harán en MONEDA NACIONAL, e indicarán el PRECIO UNITARIO del artículo ofertado, con IMPUESTOS INCLUIDOS, y precio TOTAL CON IMPUESTOS.'
  // One word off (the model wrote "indicaran" without the accent and "el" twice).
  const approx = checkQuote('Las cotizaciones se harán en MONEDA NACIONAL, e indicarán el el PRECIO UNITARIO del artículo ofertado, con IMPUESTOS INCLUIDOS', doc)
  assert.equal(approx.verified, 'approx')
  assert.ok(approx.similarity >= 0.9 && approx.similarity < 1)
  const exact = checkQuote('con IMPUESTOS INCLUIDOS, y precio TOTAL CON IMPUESTOS', doc)
  assert.equal(exact.verified, true)
  const far = checkQuote('Los precios se cotizarán en dólares estadounidenses sin impuestos', doc)
  assert.equal(far.verified, false)
  if (far.verified === false) {
    assert.ok(far.similarity < 0.9)
    assert.ok(far.fragment.length > 0)
  }
  const closest = closestFragment('precio total con impuestos', doc)
  assert.equal(closest.similarity, 1)
  assert.equal(closest.fragment, 'precio total con impuestos')
})

test('verification counts approximate as verified, and reports what was not found', () => {
  const doc = 'Los oferentes deberán estar inscriptos en RUPE en estado ACTIVO. La oferta se presentará firmada.'
  const data = conditionsSchema.parse({
    overview: 'x',
    particulars: [],
    requirements: [
      { key: 'rupe', category: 'ADMINISTRATIVO', title: 'RUPE', detail: null, mandatory: true, exclusionary: true, dueAt: null, citation: { document: 'p.pdf', page: 1, quote: 'Los oferentes deberán estar inscriptos en RUPE en estado ACTIVO' } },
      { key: 'firma', category: 'DOCUMENTO', title: 'Firma', detail: null, mandatory: true, exclusionary: false, dueAt: null, citation: { document: 'p.pdf', page: 1, quote: 'Los oferentes deberan estar inscriptos en el RUPE en estado ACTIVO' } },
      { key: 'iso', category: 'NORMA', title: 'ISO', detail: null, mandatory: true, exclusionary: false, dueAt: null, citation: { document: 'p.pdf', page: 1, quote: 'certificación ISO 9001 vigente' } },
    ],
    quoting: { currency: null, vatBasis: null, partialItemsAllowed: null, maxPrice: null, priceAdjustment: null },
    dates: { siteVisit: null, questionsDeadline: null, opening: null, deliveryMaxDays: null, offerValidityDays: null },
    evaluationCriteria: [],
  })
  const unverified: UnverifiedCitation[] = []
  const count = verifyCitations(data, new Map([['p.pdf', doc]]), unverified)
  assert.deepEqual(count, { total: 3, verified: 2, approx: 1 })
  assert.deepEqual(data.requirements.map((r) => r.citation.verified), [true, 'approx', false])
  assert.equal(unverified.length, 1)
  assert.equal(unverified[0].quote, 'certificación ISO 9001 vigente')
})

test('values not in their citation are reported with the value and the quote', () => {
  const data = conditionsSchema.parse({
    overview: 'x',
    particulars: [],
    requirements: [],
    quoting: { currency: null, vatBasis: null, partialItemsAllowed: null, maxPrice: null, priceAdjustment: null },
    dates: {
      siteVisit: { value: '2025-12-18', citation: { document: 'p.pdf', page: 1, quote: 'Las visitas podrán realizarse de lunes a viernes de 8 a 13' } },
      questionsDeadline: null,
      opening: null,
      deliveryMaxDays: null,
      offerValidityDays: { value: 60, citation: { document: 'p.pdf', page: 1, quote: 'Mantenimiento de oferta: 60 días.' } },
    },
    evaluationCriteria: [],
  })
  const mismatches: ValueMismatch[] = []
  assert.equal(verifyValues(data, mismatches), 1)
  assert.deepEqual(mismatches, [
    { field: 'dates.siteVisit', value: '2025-12-18', quote: 'Las visitas podrán realizarse de lunes a viernes de 8 a 13' },
  ])
})
