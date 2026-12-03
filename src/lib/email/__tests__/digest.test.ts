// Run with: npm test (ts-node + Node's built-in test runner).

import assert from 'node:assert/strict'
import test from 'node:test'
import { OpportunityStatus, type CompanyConfig, type Opportunity } from '@prisma/client'
import { buildDigestHtml, selectOtherTenders, type DigestOpportunityStatus } from '../digest'
import { getEmailFrom } from '../sender'
import type { NormalizedTender } from '../../pipeline/normalizer'

function tender(opportunityId: string, title: string): NormalizedTender {
  return {
    tenderId: opportunityId.replace('arce|', ''),
    opportunityId,
    title,
    description: '',
    url: `https://example.test/${opportunityId}`,
    publicationDate: null,
    organismo: '',
    tenderType: 'Compra Directa',
    source: 'ARCE',
  }
}

function opportunity(overrides: Partial<Opportunity>): Opportunity {
  return {
    id: 'opp',
    opportunityId: 'arce|1',
    externalId: '1',
    title: 'Oportunidad',
    status: OpportunityStatus.NUEVA,
    closingDate: null,
    score: 8,
    category: null,
    summary: null,
    recommendedPlay: null,
    organismo: null,
    description: null,
    objectDescription: null,
    tenderItems: null,
    url: 'https://www.gub.uy/arce/id/1',
    ...overrides,
  } as unknown as Opportunity
}

const company = { companyName: 'RR Etiquetas' } as unknown as CompanyConfig

test('selectOtherTenders drops a discarded opportunity from "otros nuevos"', () => {
  const relevant = tender('arce|1', 'ETIQUETA AUTOADHESIVA DE VINILO')
  const discarded = tender('arce|2', 'Compra Directa adjudicada 152/2026')
  const allNewTenders = [relevant, discarded]

  const statusMap = new Map<string, DigestOpportunityStatus>([
    ['arce|2', { status: OpportunityStatus.DESESTIMADA, closingDate: null }],
  ])

  const { others, dropped } = selectOtherTenders(
    allNewTenders,
    new Set(['arce|1']), // shown as relevant
    statusMap,
    new Date()
  )

  assert.equal(others.length, 0) // 0 otros nuevos
  assert.equal(dropped, 1)
})

test('selectOtherTenders keeps a classified-but-unsaved tender', () => {
  // A tender with no saved opportunity (classified not-relevant) still shows.
  const other = tender('arce|3', 'Mantenimiento general')
  const { others, dropped } = selectOtherTenders([other], new Set(), new Map(), new Date())
  assert.equal(others.length, 1)
  assert.equal(dropped, 0)
})

test('email shows only the relevant one (as pedido) and "Otros llamados nuevos (0)"', () => {
  const relevantOpp = opportunity({
    opportunityId: 'arce|1',
    title: 'ETIQUETA AUTOADHESIVA DE VINILO',
    status: OpportunityStatus.NUEVA,
  })

  const html = buildDigestHtml([relevantOpp], [], [], [], company, '26 de noviembre', 1)

  // Title now rendered as the (sentence-cased) pedido, not the raw uppercase title.
  assert.ok(html.includes('Etiqueta autoadhesiva de vinilo'))
  assert.ok(html.includes('Otros llamados nuevos (0)'))
  assert.ok(!html.includes('152/2026'))
})

test('digest content: CIERRA HOY, 24h times, Puntaje, Cribal links, no railway/resend', () => {
  process.env.NEXT_PUBLIC_SITE_URL = 'https://cribal.uy'

  // now = Mon 30/11/2026 09:00 Montevideo (12:00Z).
  const now = new Date(Date.UTC(2026, 10, 30, 12, 0, 0))
  const closesToday = new Date(Date.UTC(2026, 10, 30, 16, 0, 0)) // today 16:00
  const closesTomorrow = new Date(Date.UTC(2026, 11, 1, 12, 0, 0)) // Tue 01/12 12:00 → 1 business day
  const closesIn3 = new Date(Date.UTC(2026, 11, 3, 10, 0, 0)) // Thu 03/12 10:00 → 3 business days

  const in3 = opportunity({
    id: 'opp-3',
    opportunityId: 'arce|3',
    title: 'Servicio de vigilancia',
    objectDescription: 'Servicio de vigilancia',
    closingDate: closesIn3,
    score: 6,
    organismo: 'Organismo C',
  })
  const today = opportunity({
    id: 'opp-today',
    opportunityId: 'arce|10',
    title: 'Insumos de limpieza',
    objectDescription: 'Insumos de limpieza',
    closingDate: closesToday,
    score: 9,
    organismo: 'Organismo A',
  })
  const tomorrow = opportunity({
    id: 'opp-tom',
    opportunityId: 'arce|11',
    title: 'Equipos informáticos',
    objectDescription: 'Equipos informáticos',
    closingDate: closesTomorrow,
    score: 7,
    organismo: 'Organismo B',
  })

  // Pass them out of order to prove the section sorts by closing asc.
  const html = buildDigestHtml(
    [in3, today, tomorrow],
    [],
    [today],
    [],
    company,
    '30 de noviembre',
    3,
    { now }
  )

  // Closing-today label and no "0 días hábiles".
  assert.ok(html.includes('CIERRA HOY · 16:00'), 'missing CIERRA HOY label')
  assert.ok(!html.includes('0 DÍAS HÁBILES') && !html.includes('0 DÍA HÁBIL'))
  // 24h times (HH:mm), never a 12-hour am/pm marker.
  assert.ok(html.includes('16:00'))
  assert.ok(html.includes('30/11/2026 16:00')) // urgent card shows the full wall datetime
  assert.ok(!/\b[ap]\.?\s?m\.?/i.test(html), '12-hour am/pm marker leaked into email')
  // Countdown labels for the other two.
  assert.ok(html.includes('CIERRA EN 1 DÍA HÁBIL'))
  assert.ok(html.includes('CIERRA EN 3 DÍAS HÁBILES'))
  // Puntaje, never "Score".
  assert.ok(html.includes('Puntaje 9'))
  assert.ok(!html.includes('Score '))
  // Every card's primary CTA links to the ficha on the canonical site URL.
  assert.ok(html.includes('https://cribal.uy/oportunidades/opp-today?tab=detalle'))
  assert.ok(html.includes('Ver en Cribal →'))
  assert.ok(html.includes('Ver en ARCE'))
  // Relevantes sorted by closing asc: today before tomorrow before +3.
  const iToday = html.indexOf('Insumos de limpieza')
  const iTom = html.indexOf('Equipos informáticos')
  const iIn3 = html.indexOf('Servicio de vigilancia')
  assert.ok(iToday < iTom && iTom < iIn3, 'relevantes not ordered by closing asc')
  // No legacy hosts anywhere.
  assert.ok(!html.includes('railway.app'), 'railway host leaked into email')
  assert.ok(!html.includes('resend.dev'), 'resend.dev leaked into email')
})

test('sender is the verified cribal.uy address, never resend.dev', () => {
  const previous = process.env.EMAIL_FROM
  delete process.env.EMAIL_FROM
  const from = getEmailFrom()
  assert.ok(from.includes('notificaciones@cribal.uy'))
  assert.ok(!from.includes('resend.dev'))
  if (previous !== undefined) process.env.EMAIL_FROM = previous
})
