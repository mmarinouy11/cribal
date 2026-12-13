// Run with: npm test (ts-node + Node's built-in test runner).

import assert from 'node:assert/strict'
import test from 'node:test'
import { OpportunityStatus, LeadKind, type CompanyConfig, type Opportunity } from '@prisma/client'
import { buildDigestText } from '../digest'
import { buildMorningText } from '../morning'
import { buildWelcomeText } from '../welcome'
import { buildLeadConfirmationText } from '../lead'
import { buildResetLinkText } from '../password-reset'

process.env.NEXT_PUBLIC_SITE_URL = 'https://cribal.uy'

const now = new Date(Date.UTC(2026, 10, 30, 12, 0, 0))

function opportunity(overrides: Partial<Opportunity>): Opportunity {
  return {
    id: 'opp',
    opportunityId: 'arce|1',
    externalId: '1',
    title: 'Servicio de limpieza',
    status: OpportunityStatus.NUEVA,
    closingDate: new Date(Date.UTC(2026, 10, 30, 16, 0, 0)),
    score: 9,
    category: null,
    summary: null,
    recommendedPlay: null,
    organismo: 'Organismo A',
    description: null,
    objectDescription: 'Servicio de limpieza',
    tenderItems: null,
    url: 'https://www.gub.uy/arce/id/1',
    ...overrides,
  } as unknown as Opportunity
}

const company = { companyName: 'RR Etiquetas' } as unknown as CompanyConfig

test('digest text is present and carries the main Cribal + ARCE links', () => {
  const opp = opportunity({})
  const text = buildDigestText([opp], [], [opp], [], company, '30 de noviembre', 1, { now })
  assert.ok(text.length > 0)
  assert.ok(text.includes('RR Etiquetas'))
  assert.ok(text.includes('Cierra hoy'))
  assert.ok(text.includes('Puntaje 9'))
  // Main links: the ficha on the site URL and the ARCE listing.
  assert.ok(text.includes('https://cribal.uy/oportunidades/opp?tab=detalle'))
  assert.ok(text.includes('https://www.gub.uy/arce/id/1'))
  assert.ok(text.includes('https://cribal.uy/tablero'))
  // No HTML leaked into the text part.
  assert.ok(!text.includes('<'))
})

test('morning text carries the propuesta and ARCE links', () => {
  const opp = opportunity({})
  const text = buildMorningText(
    {
      recipient: 'a@x.uy',
      sections: [
        {
          companyId: 'c',
          companyName: 'RR Etiquetas',
          closings: [{ opportunityId: opp.id, pedido: 'Etiquetas', ref: 'CD 1/2026', closingAt: opp.closingDate as Date, arceUrl: opp.url }],
          gestiones: [],
          actaNotices: [],
        },
      ],
    },
    now,
    'https://cribal.uy/baja?token=t'
  )
  assert.ok(text.includes('https://cribal.uy/oportunidades/opp?tab=propuesta'))
  assert.ok(text.includes('https://www.gub.uy/arce/id/1'))
  assert.ok(text.includes('https://cribal.uy/baja?token=t'))
  assert.ok(!text.includes('<'))
})

test('welcome text carries the tablero link', () => {
  const text = buildWelcomeText('Ana', 'RR Etiquetas')
  assert.ok(text.includes('Ana'))
  assert.ok(text.includes('https://cribal.uy/tablero'))
  assert.ok(!text.includes('<'))
})

test('lead confirmation text carries the Cribal link for both kinds', () => {
  for (const kind of [LeadKind.NICHOS_NEWSLETTER, LeadKind.CONTACT]) {
    const text = buildLeadConfirmationText(kind)
    assert.ok(text.length > 0)
    assert.ok(text.includes('https://cribal.uy'))
    assert.ok(!text.includes('<'))
  }
})

test('newsletter confirmation has enough real text: cadence, link, unsubscribe/reply', () => {
  const text = buildLeadConfirmationText(LeadKind.NICHOS_NEWSLETTER)
  // Several sentences worth of body, not a one-liner.
  assert.ok(text.length > 220, 'newsletter copy too short')
  assert.ok(text.includes('semana'), 'should state how often')
  assert.ok(text.includes('cribal.uy'))
  assert.ok(/baja|respond/i.test(text), 'should explain unsubscribe/reply')
})

test('reset-link text carries the single-use URL', () => {
  const url = 'https://cribal.uy/recuperar/abc123'
  const text = buildResetLinkText('Ana', url)
  assert.ok(text.includes(url))
  assert.ok(!text.includes('<'))
})

test('digest: a relevant opportunity without closing date says so, never as a normal call', () => {
  const now = new Date('2026-12-07T12:00:00Z')
  const opp = opportunity({ closingDate: null })
  const text = buildDigestText([opp], [], [], [], company, '7 de diciembre', 1, { now })
  assert.ok(text.includes('Sin fecha de cierre informada · verificá en ARCE'), text)
})
