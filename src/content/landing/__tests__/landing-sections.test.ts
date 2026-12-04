// Run with: npm test (ts-node + Node's built-in test runner).

import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  CAMARA,
  DIFFERENTIATORS,
  FOOTER_LINKS,
  NEWSLETTER,
  PROBLEM,
  footerContact,
  homeFaqGroups,
  ivaFaq,
  trustLines,
  visibleFacts,
  SOCIO_BAND,
  SOCIO_STEPS_PAGE,
  howItWorks,
  sharedDifferentiators,
  type Fact,
} from '../copy'

function withContactEmail<T>(value: string | undefined, fn: () => T): T {
  const saved = process.env.LANDING_CONTACT_EMAIL
  if (value === undefined) delete process.env.LANDING_CONTACT_EMAIL
  else process.env.LANDING_CONTACT_EMAIL = value
  try {
    return fn()
  } finally {
    if (saved === undefined) delete process.env.LANDING_CONTACT_EMAIL
    else process.env.LANDING_CONTACT_EMAIL = saved
  }
}

test('a fact without a source URL is not rendered', () => {
  const noUrl: Fact = { value: '1', label: 'x', sourceName: 'y', sourceUrl: null, asOf: 'z' }
  const empty: Fact = { ...noUrl, sourceUrl: '' }
  const withUrl: Fact = { ...noUrl, sourceUrl: 'https://example.org' }
  assert.deepEqual(visibleFacts([noUrl, empty, withUrl]), [withUrl])
})

test('PROBLEM facts: weekly ARCE count kept (no URL yet → hidden); adjudicaciones and RUPE shown', () => {
  const weekly = PROBLEM.facts.find((f) => f.value === '≈1.500')
  assert.equal(weekly?.label, 'compras publicadas por semana en ARCE')
  assert.equal(weekly?.sourceUrl, null)
  assert.deepEqual(
    visibleFacts().map((f) => f.value),
    ['1.652.763', '46.452']
  )
  const rupe = visibleFacts().find((f) => f.value === '46.452')
  assert.equal(rupe?.label, 'proveedores activos en RUPE')
  assert.ok(rupe?.sourceUrl.endsWith('Curso%20Validadores_2023.pdf'))
})

test('newsletter sample is labelled as illustrative', () => {
  assert.equal(NEWSLETTER.sampleLabel, 'Ejemplo ilustrativo')
})

test('trust: independence from ARCE and the contact email from env', () => {
  withContactEmail('soporte@cribal.uy', () => {
    const lines = trustLines()
    assert.equal(lines.independence, 'Cribal es un servicio independiente, sin vínculo con ARCE.')
    assert.equal(lines.contactEmail, 'soporte@cribal.uy')
  })
  withContactEmail(undefined, () => assert.equal(trustLines().contactEmail, null))
})

test('six differentiators, the last one is the branded report', () => {
  assert.equal(DIFFERENTIATORS.length, 6)
  assert.deepEqual(DIFFERENTIATORS[5], {
    title: 'Informe con tu marca',
    body: 'Cada mes, un informe por cliente con tu logo: oportunidades, ofertas y nichos.',
    audience: 'socio',
  })
})

test('cámara copy, and the section comes before the final CTA on the home page', () => {
  assert.equal(CAMARA.body, 'Ofrecé Cribal a tus empresas asociadas, con informe sectorial. Hablemos.')
  const page = readFileSync(join(__dirname, '..', '..', '..', 'app', 'page.tsx'), 'utf8')
  assert.ok(page.indexOf('<CamaraSection />') < page.indexOf('<FinalCta '))
})

test('footer: the agreed links plus contact', () => {
  assert.deepEqual(
    FOOTER_LINKS.map((l) => [l.label, l.href]),
    [
      ['Para estudios', '/socios'],
      ['Para empresas', '/empresas'],
      ['Precios', '/precios'],
      ['Boletín', '/boletin-de-nichos'],
      ['Privacidad', '/privacidad'],
      ['Términos', '/terminos'],
    ]
  )
  withContactEmail('soporte@cribal.uy', () =>
    assert.deepEqual(footerContact(), { label: 'soporte@cribal.uy', href: 'mailto:soporte@cribal.uy' })
  )
  withContactEmail(undefined, () => assert.equal(footerContact().href, '/precios#contacto'))
})

test('FAQ (home and precios): trial end, cancellation and payment', () => {
  const expected = {
    '¿Qué pasa al terminar la prueba?':
      'Activás tu suscripción y seguís como estabas: no perdés tu configuración ni tus oportunidades.',
    '¿Puedo cancelar cuando quiera?':
      'Sí. En el mensual cancelás cuando quieras y no se renueva. En el anual, usás el año ya pago y no se renueva.',
    '¿Cómo se paga?': 'Con tarjeta de crédito. Emitimos e-factura.',
  }
  for (const faq of [homeFaqGroups().flatMap((g) => g.items), ivaFaq()]) {
    for (const [q, a] of Object.entries(expected)) {
      assert.equal(faq.find((f) => f.q === q)?.a, a, q)
    }
  }
})

test('home "Lo que te da Cribal": only the shared functions (2x2)', () => {
  assert.deepEqual(
    sharedDifferentiators().map((d) => d.title),
    ['Nichos', 'Precios de referencia', 'Chat con el pliego', 'Propuestas exportables']
  )
})

test('socio band: three exclusive items, CTA and link to /socios', () => {
  assert.equal(SOCIO_BAND.title, 'Para estudios y consultores: lo que nadie más tiene')
  assert.deepEqual(
    SOCIO_BAND.items.map((i) => [i.title, i.body]),
    [
      ['Tablero de varias empresas', 'Todos tus clientes en una sola pantalla.'],
      ['Informe con tu marca', 'Cada mes, un informe por cliente con tu logo: oportunidades, ofertas y nichos.'],
      ['Clientes como lectores', 'Tu cliente ve solo su empresa, si lo invitás.'],
    ]
  )
  assert.deepEqual(SOCIO_BAND.cta, { label: 'Probá 30 días gratis', href: '/register?plan=socio' })
  assert.deepEqual(SOCIO_BAND.more, { label: 'Ver más para estudios', href: '/socios' })
})

test('Cómo funciona (generic) and the OCDS wording; /socios keeps its steps', () => {
  const saved = process.env.LANDING_OCDS_LIVE
  try {
    delete process.env.LANDING_OCDS_LIVE
    const copy = howItWorks()
    assert.equal(copy.title, 'Cómo funciona')
    assert.deepEqual(copy.steps, [
      'Contanos a qué se dedica tu empresa: la IA arma tu perfil.',
      'Cribal revisa ARCE todos los días hábiles y clasifica cada llamado.',
      'Recibís alertas de lo que conviene y de lo que vence.',
    ])
    assert.equal(copy.note, '¿Gestionás clientes? Se repite por cada uno, en el mismo tablero, con informe mensual con tu marca.')
    process.env.LANDING_OCDS_LIVE = 'true'
    assert.equal(howItWorks().steps[1], 'Cribal revisa ARCE en tiempo real y clasifica cada llamado.')
  } finally {
    if (saved === undefined) delete process.env.LANDING_OCDS_LIVE
    else process.env.LANDING_OCDS_LIVE = saved
  }
  assert.equal(SOCIO_STEPS_PAGE[0].title, 'Cargás a tus clientes: la IA arma cada perfil.')
})

test('home FAQ grouped by audience', () => {
  assert.deepEqual(
    homeFaqGroups().map((g) => [g.heading, g.items.map((i) => i.q)]),
    [
      [
        'Si sos empresa',
        [
          '¿Necesito tarjeta para probar?',
          '¿Qué pasa al terminar la prueba?',
          '¿Puedo cancelar cuando quiera?',
          '¿Cómo se paga?',
          '¿De dónde salen los datos?',
          '¿Los precios incluyen IVA?',
        ],
      ],
      [
        'Si gestionás clientes',
        [
          '¿Puedo gestionar las empresas de mis clientes?',
          '¿Mi cliente ve lo que hago?',
          '¿El informe lleva mi marca?',
          '¿Qué pasa cuando ARCE cambie de sistema?',
        ],
      ],
    ]
  )
})
