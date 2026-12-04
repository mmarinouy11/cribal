// Run with: npm test (ts-node + Node's built-in test runner).
//
// Guards for the landing decisions of 4-dic-2026: there is no free socio plan.

import assert from 'node:assert/strict'
import test from 'node:test'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { CTA_PRIMARY, FINAL_CTA, HERO, SEO, homeFaq, socioFaq } from '../copy'
import { PLANS } from '../pricing'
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

test('socio CTAs: 30-day trial with up to 5 clients', () => {
  assert.deepEqual(CTA_PRIMARY, { label: 'Probá gratis', href: '/register?plan=socio' })
  assert.deepEqual(HERO.primary, {
    label: 'Probá 30 días gratis con hasta 5 clientes',
    href: '/register?plan=socio',
  })
  assert.ok(HERO.subtitle.endsWith('Probá 30 días gratis con hasta 5 clientes, sin tarjeta.'))
  assert.equal(FINAL_CTA.heading, 'Probá Cribal 30 días con tus clientes.')
  for (const description of [SEO.home.description, SEO.home.twitterDescription, SEO.socios.description]) {
    assert.ok(description.includes('Probá 30 días gratis con hasta 5 clientes.'))
  }
})

test('FAQ: managing client companies', () => {
  const answer = 'Sí: el plan Socio incluye 5 clientes y cada uno extra cuesta USD 15/mes. Probalo 30 días gratis.'
  for (const faq of [homeFaq(), socioFaq()]) {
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
