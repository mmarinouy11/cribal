// Run with: npm test (ts-node + Node's built-in test runner).
//
// Guards for the landing decisions of 4-dic-2026: there is no free socio plan.

import assert from 'node:assert/strict'
import test from 'node:test'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import {
  AUDIENCE_CTAS,
  CTA_PRIMARY,
  FINAL_CTA,
  HERO,
  HERO_ILLUSTRATION,
  PERSONA_CARDS,
  SEO,
  SOCIO_TRIAL_CTA,
  homeFaqGroups,
  socioFaq,
} from '../copy'
import { orderByPersona, resolvePersona } from '../persona'
import { PLANS, getPlan, trialPriceLine } from '../pricing'
import { planOffer } from '../structured-data'
import { legacyPlanRedirect } from '../../../lib/middleware-paths'

const ROOT = join(__dirname, '..', '..', '..', '..')
const LANDING_SOURCES = [
  'src/content/landing',
  'src/components/landing',
  'src/app/page.tsx',
  'src/app/socios',
  'src/app/empresas',
  'src/app/precios',
  'src/app/boletin-de-nichos',
  'src/app/register',
]

function files(rel: string): string[] {
  const full = join(ROOT, rel)
  if (!statSync(full).isDirectory()) return [full]
  return readdirSync(full).flatMap((name) =>
    name === '__tests__' ? [] : files(relative(ROOT, join(full, name)))
  )
}

test('no landing source mentions the removed free plan', () => {
  for (const file of LANDING_SOURCES.flatMap(files)) {
    const src = readFileSync(file, 'utf8')
    assert.ok(!/Gratis hasta 2/i.test(src), `${relative(ROOT, file)} says "Gratis hasta 2"`)
    assert.ok(!src.includes('socio-inicial'), `${relative(ROOT, file)} mentions socio-inicial`)
    assert.ok(!src.includes('Socio Inicial'), `${relative(ROOT, file)} mentions Socio Inicial`)
  }
})

test('header CTA and /socios trial CTA: 30-day trial with up to 5 clients', () => {
  assert.deepEqual(CTA_PRIMARY, { label: 'Probá gratis', href: '/register?plan=socio' })
  assert.deepEqual(SOCIO_TRIAL_CTA, {
    label: 'Probá 30 días gratis con hasta 5 clientes',
    href: '/register?plan=socio',
  })
  assert.ok(HERO.socio.subtitle.endsWith('Probá 30 días gratis con hasta 5 clientes, sin tarjeta.'))
  for (const description of [SEO.home.description, SEO.home.twitterDescription, SEO.socios.description]) {
    assert.ok(description.includes('Probá 30 días gratis con hasta 5 clientes.'))
  }
})

test('hero v4: two audiences, neutral copy, alt titles kept', () => {
  assert.equal(HERO.title, 'Ganá más licitaciones del Estado. Para tu empresa o para todos tus clientes.')
  assert.equal(
    HERO.subtitle,
    'Cribal lee cada publicación de ARCE, la cruza con tu perfil y te avisa qué conviene, qué vence y dónde hay demanda que nadie cubrió.'
  )
  assert.deepEqual(
    [...HERO.altTitles],
    [
      'Las licitaciones del Estado que te convienen, sin revisar ARCE a mano.',
      'Las licitaciones de todos tus clientes, en un solo tablero.',
    ]
  )
  assert.equal(HERO.socio.title, 'Las licitaciones de todos tus clientes, en un solo tablero.')
  assert.deepEqual(AUDIENCE_CTAS, {
    empresa: { label: 'Para mi empresa: probá 14 días', href: '/register?plan=empresa' },
    socio: { label: 'Para mis clientes: probá 30 días', href: '/register?plan=socio' },
  })
  assert.equal(SEO.home.title, 'Cribal — Licitaciones del Estado para empresas, estudios y consultores')
  assert.equal(FINAL_CTA.heading, 'Probá Cribal gratis: 14 días para tu empresa, 30 días con tus clientes.')
})

test('hero illustration: one company tablero, visual selector + "3 clientes", fictional', () => {
  assert.equal(HERO_ILLUSTRATION.selector, 'Todas mis empresas')
  assert.equal(HERO_ILLUSTRATION.clientsChip, '3 clientes')
  assert.deepEqual(
    HERO_ILLUSTRATION.rows.slice(0, 3).map((r) => `${r.item} · ${r.tag}`),
    [
      'Equipos informáticos · Cierra en 2 días',
      'Servicio de limpieza · Nicho desierto',
      'Mobiliario de oficina · Relevante',
    ]
  )
})

test('variant ?para=estudios (or an estudio/contador utm_campaign) → persona socio', () => {
  assert.equal(resolvePersona(undefined), 'neutral')
  assert.equal(resolvePersona({}), 'neutral')
  assert.equal(resolvePersona({ para: 'estudios' }), 'socio')
  assert.equal(resolvePersona({ para: ['Estudios'] }), 'socio')
  assert.equal(resolvePersona({ para: 'empresas' }), 'neutral')
  assert.equal(resolvePersona({ utm_campaign: 'lanzamiento_estudios_dic' }), 'socio')
  assert.equal(resolvePersona({ utm_campaign: 'Contadores-UY' }), 'socio')
  assert.equal(resolvePersona({ utm_campaign: 'empresas' }), 'neutral')
})

test('persona order: empresa first by default, socio first in the variant', () => {
  const items = { empresa: 'E', socio: 'S' }
  assert.deepEqual(orderByPersona('neutral', items), ['E', 'S'])
  assert.deepEqual(orderByPersona('socio', items), ['S', 'E'])
})

test('home keeps canonical "/" for every variant', () => {
  const page = readFileSync(join(ROOT, 'src/app/page.tsx'), 'utf8')
  assert.ok(page.includes("alternates: { canonical: '/' }"))
})

test('FAQ: managing client companies', () => {
  const answer = 'Sí: el plan Socio incluye 5 clientes y cada uno extra cuesta USD 15/mes. Probalo 30 días gratis.'
  for (const faq of [homeFaqGroups().flatMap((g) => g.items), socioFaq()]) {
    assert.equal(faq.find((f) => f.q === '¿Puedo gestionar las empresas de mis clientes?')?.a, answer)
  }
})

test('JSON-LD never announces a free plan', () => {
  for (const offer of PLANS.map(planOffer)) {
    assert.ok(Number(offer.price) > 0, `${offer.name} price ${offer.price}`)
  }
})

test('old /register?plan=socio-inicial links go to plan=socio', () => {
  assert.equal(legacyPlanRedirect('/register', '?plan=socio-inicial'), '/register?plan=socio')
  assert.equal(
    legacyPlanRedirect('/register', '?utm_source=x&plan=socio-inicial'),
    '/register?utm_source=x&plan=socio'
  )
  assert.equal(legacyPlanRedirect('/register', '?plan=socio'), null)
  assert.equal(legacyPlanRedirect('/precios', '?plan=socio-inicial'), null)
})

test('persona cards: copy and price lines derived from pricing.ts', () => {
  assert.equal(PERSONA_CARDS.empresa.title, 'Para tu empresa')
  assert.equal(PERSONA_CARDS.empresa.pain, 'Te perdés llamados y cotizás sin saber a cuánto se adjudicó antes.')
  assert.equal(PERSONA_CARDS.empresa.promise, 'Solo lo relevante, nichos que otros no ven y precios de referencia.')
  assert.deepEqual(PERSONA_CARDS.empresa.cta, { label: 'Probá 14 días gratis', href: '/register?plan=empresa' })
  assert.equal(PERSONA_CARDS.socio.title, 'Para estudios y consultores')
  assert.equal(PERSONA_CARDS.socio.badge, 'Solo en Cribal')
  assert.equal(PERSONA_CARDS.socio.pain, 'Revisás ARCE a mano para cada cliente y no tenés cómo mostrar tu trabajo.')
  assert.equal(PERSONA_CARDS.socio.promise, 'Todos tus clientes en un tablero, con informe mensual con tu marca.')
  assert.deepEqual(PERSONA_CARDS.socio.cta, { label: 'Probá 30 días gratis', href: '/register?plan=socio' })
  assert.equal(trialPriceLine(getPlan('empresa')), 'USD 29 + IVA/mes · 14 días gratis, sin tarjeta')
  assert.equal(trialPriceLine(getPlan('socio')), 'USD 99 + IVA/mes con 5 clientes · 30 días gratis, sin tarjeta')
})
