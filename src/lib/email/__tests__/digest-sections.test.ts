import assert from 'node:assert/strict'
import test from 'node:test'
import { OpportunityStatus, type CompanyConfig, type Opportunity } from '@prisma/client'
import { buildDigestHtml, buildDigestText, buildSubject, upcomingClosings } from '../digest'
import { dueGestiones, dueLabel, type GestionSource } from '../gestiones'
import { opportunityShortRef } from '@/lib/opportunities/opportunity-labels'
import type { StoredConditions } from '@/lib/tender-conditions/stored'
import type { Requirement } from '@/lib/tender-conditions/schema'

// Montevideo = UTC-3. `now`: Wednesday 09/12/2026 12:00 in Montevideo (the criba).
const now = new Date('2026-12-09T15:00:00Z')
const wall = (iso: string) => new Date(`${iso}:00Z`)

const cite = (quote: string, valueVerified?: boolean) => ({
  document: 'pliego.pdf',
  page: 1,
  quote,
  verified: true,
  ...(valueVerified === undefined ? {} : { valueVerified }),
})
const req = (over: Partial<Requirement> & Pick<Requirement, 'key' | 'title'>): Requirement => ({
  category: 'DOCUMENTO',
  detail: null,
  mandatory: true,
  exclusionary: false,
  dueAt: null,
  handling: 'EXTERNAL',
  citation: cite('cita'),
  ...over,
})
const conditions = (over: Partial<StoredConditions>): StoredConditions => ({
  overview: 'x',
  particulars: [],
  requirements: [],
  quoting: { currency: null, vatBasis: null, partialItemsAllowed: null, maxPrice: null, priceAdjustment: null },
  dates: { siteVisit: null, questionsDeadline: null, opening: null, deliveryMaxDays: null, offerValidityDays: null },
  evaluationCriteria: [],
  documents: [],
  verification: { total: 0, verified: 0 },
  ...over,
})

const corte: GestionSource = {
  opportunityId: 'opp-corte',
  ref: 'CD 7044/2026 Corte Electoral',
  conditions: conditions({
    requirements: [
      req({ key: 'visita', title: 'Visita obligatoria', category: 'VISITA', exclusionary: true, dueAt: '2026-12-10T10:00', citation: cite('visita el 10/12 a las 10:00') }),
      req({ key: 'rupe', title: 'Inscripción en RUPE', dueAt: '2026-12-11', citation: cite('RUPE al 11/12') }),
      // Marked "Hecho": not listed.
      req({ key: 'bps', title: 'Certificado BPS', dueAt: '2026-12-10', citation: cite('BPS al 10/12') }),
      // Not trusted (the value is not in its citation): not listed.
      req({ key: 'muestras', title: 'Muestras', dueAt: '2026-12-11', citation: cite('entregar muestras', false) }),
      // Beyond 3 business days (Wed → Mon 14/12 is the 3rd): not listed.
      req({ key: 'garantia', title: 'Garantía', category: 'GARANTIA', dueAt: '2026-12-15', citation: cite('al 15/12') }),
      // Today: the morning e-mail's, not the digest's.
      req({ key: 'dgi', title: 'Certificado DGI', dueAt: '2026-12-09T17:00', citation: cite('DGI 09/12 17:00') }),
      // IN_PROPOSAL: not a gestión.
      req({ key: 'ficha', title: 'Ficha técnica', handling: 'IN_PROPOSAL', dueAt: '2026-12-10', citation: cite('ficha 10/12') }),
    ],
    dates: {
      siteVisit: null,
      questionsDeadline: { value: '2026-12-11T12:00', citation: cite('consultas hasta el 11/12 a las 12:00') },
      opening: null,
      deliveryMaxDays: null,
      offerValidityDays: null,
    },
  }),
  checks: new Map([['bps', { status: 'DONE' as const }]]),
  // ARCE's "Aclaraciones hasta" wins over the pliego's.
  arceClarifications: '2026-12-14T12:00',
}

test('gestiones (digest): trusted, not marked, EXTERNAL, from tomorrow through 3 business days; excluyentes first', () => {
  const items = dueGestiones([corte], 'next', now)
  assert.deepEqual(
    items.map((i) => [i.title, i.dueAt, i.exclusionary]),
    [
      ['Visita obligatoria', '2026-12-10T10:00', true],
      ['Inscripción en RUPE', '2026-12-11', false],
      ['Consultas / aclaraciones hasta', '2026-12-14T12:00', false],
    ]
  )
  assert.equal(`${items[0].title} · ${dueLabel(items[0].dueAt, now)} · ${items[0].ref}`, 'Visita obligatoria · vence mañana 10:00 · CD 7044/2026 Corte Electoral')
  assert.equal(dueLabel('2026-12-14T12:00', now), 'vence el lun 14/12 12:00')
  assert.equal(dueLabel('2026-12-11', now), 'vence el vie 11/12')
  // The morning: today's, still ahead.
  assert.deepEqual(dueGestiones([corte], 'today', now).map((i) => i.title), ['Certificado DGI'])
  assert.deepEqual(dueGestiones([corte], 'today', new Date('2026-12-09T21:00:00Z')), []) // 18:00: already past
})

test('a step due at the very date and time of the closing is not a gestión (it is the closing)', () => {
  const withClosing = { ...corte, closing: '2026-12-10T10:00' }
  assert.ok(!dueGestiones([withClosing], 'next', now).some((i) => i.title === 'Visita obligatoria'))
  // Same day, another time: still listed; a date-only step on the closing day too.
  assert.ok(dueGestiones([{ ...corte, closing: '2026-12-10T11:00' }], 'next', now).some((i) => i.title === 'Visita obligatoria'))
  assert.ok(dueGestiones([{ ...corte, closing: '2026-12-11T11:00' }], 'next', now).some((i) => i.title === 'Inscripción en RUPE'))
})

test('short reference of a call: "CD 7044/2026 Corte Electoral"', () => {
  assert.equal(
    opportunityShortRef({ title: 'Compra Directa 7044/2026', tenderType: 'Compra Directa', organismo: 'Corte Electoral' }),
    'CD 7044/2026 Corte Electoral'
  )
})

test('subject: what the e-mail carries, never a countdown', () => {
  assert.equal(
    buildSubject('Visuar Uruguay', { relevant: 3, newCount: 10, closings: 2, gestiones: 0 }),
    'Cribal · Visuar Uruguay — 3 oportunidades nuevas · 2 cierres próximos'
  )
  assert.equal(
    buildSubject('Visuar Uruguay', { relevant: 0, newCount: 1, closings: 0, gestiones: 1 }),
    'Cribal · Visuar Uruguay — 1 llamado nuevo · 1 gestión por vencer'
  )
  assert.equal(buildSubject('Visuar Uruguay', { relevant: 0, newCount: 0, closings: 1, gestiones: 0 }), 'Cribal · Visuar Uruguay — 1 cierre próximo')
})

test('order: new opportunities, then próximos cierres, then gestiones (html and text)', () => {
  const opp = (over: Partial<Opportunity>) =>
    ({
      id: 'o',
      opportunityId: 'arce|1',
      externalId: '1',
      title: 'Oportunidad',
      status: OpportunityStatus.NUEVA,
      closingDate: null,
      score: 8,
      category: null,
      summary: null,
      recommendedPlay: null,
      organismo: 'Corte Electoral',
      description: null,
      objectDescription: null,
      tenderItems: null,
      url: 'https://www.comprasestatales.gub.uy/consultas/detalle/id/1',
      ...over,
    }) as unknown as Opportunity
  const fresh = opp({ id: 'nueva', title: 'Equipos de aire acondicionado', objectDescription: 'Equipos de aire acondicionado' })
  const closing = opp({
    id: 'cierra',
    title: 'Heladeras',
    objectDescription: 'Heladeras',
    status: OpportunityStatus.PROCESANDO,
    closingDate: wall('2026-12-21T11:00'),
  })
  const company = { companyName: 'Visuar Uruguay' } as unknown as CompanyConfig
  const gestiones = dueGestiones([corte], 'next', now)
  const html = buildDigestHtml([fresh], [], [closing], [], company, '9 de diciembre', 1, { now, gestiones })
  const text = buildDigestText([fresh], [], [closing], [], company, '9 de diciembre', 1, { now, gestiones })
  for (const body of [html, text]) {
    const iNew = body.indexOf('Equipos de aire acondicionado')
    const iClose = body.search(/PR[ÓO]XIMOS CIERRES/)
    const iGest = body.search(/Gestiones que vencen|GESTIONES QUE VENCEN/)
    assert.ok(iNew >= 0 && iClose > iNew && iGest > iClose, `order ${iNew} ${iClose} ${iGest}`)
    assert.ok(body.includes('Visita obligatoria · vence mañana 10:00 · CD 7044/2026 Corte Electoral'))
    assert.ok(body.includes('Cierra en 8 días hábiles'))
  }
  // The closing in 8 business days is not red.
  assert.ok(!/color:#(?:dc2626|ef4444);[^"]*">Cierra en 8/.test(html))
})

test('próximos cierres: from tomorrow through 3 business days, never repeating an opportunity shown as new (1394219, 11/12)', () => {
  const o = (id: string, at: string | null) => ({ id, closingDate: at ? wall(at) : null }) as unknown as Opportunity
  const armada = o('armada-1394219', '2026-12-11T10:00')
  const list = [armada, o('hoy', '2026-12-09T17:00'), o('viernes', '2026-12-11T12:00'), o('lunes', '2026-12-14T12:00'), o('martes', '2026-12-15T12:00'), o('sin-fecha', null)]
  assert.deepEqual(upcomingClosings(list, new Set(), now).map((x) => x.id), ['armada-1394219', 'viernes', 'lunes'])
  assert.deepEqual(upcomingClosings(list, new Set(['armada-1394219']), now).map((x) => x.id), ['viernes', 'lunes'])
})

test('no empty sections: no "(0)" heading nor "No hay …" filler (html and text)', () => {
  const company = { companyName: 'Visuar Uruguay' } as unknown as CompanyConfig
  const closingSoon = {
    id: 'cierra',
    opportunityId: 'arce|2',
    title: 'Heladeras',
    objectDescription: 'Heladeras',
    status: OpportunityStatus.PROCESANDO,
    closingDate: wall('2026-12-11T11:00'),
    score: 7,
    organismo: 'OSE',
    url: 'https://www.comprasestatales.gub.uy/consultas/detalle/id/2',
  } as unknown as Opportunity
  // Only a closing: no relevant, no other new tenders, no gestiones.
  const html = buildDigestHtml([], [], [closingSoon], [], company, '9 de diciembre', 0, { now })
  const text = buildDigestText([], [], [closingSoon], [], company, '9 de diciembre', 0, { now })
  for (const body of [html, text]) {
    assert.ok(!/\(0\)/.test(body), 'empty section heading')
    assert.ok(!/No hay otros|Sin oportunidades relevantes/i.test(body))
    assert.ok(!/OTROS LLAMADOS NUEVOS|Otros llamados nuevos|Relevantes para postular|RELEVANTES PARA POSTULAR|Gestiones que vencen|GESTIONES QUE VENCEN/.test(body))
    assert.ok(/PR[ÓO]XIMOS CIERRES \(1\)/.test(body))
  }
})

test('"Otros llamados nuevos": the ficha when the company has the opportunity, else only ARCE as the button', () => {
  const company = { companyName: 'Visuar Uruguay' } as unknown as CompanyConfig
  const tender = (id: string, title: string) => ({
    tenderId: id,
    opportunityId: `arce|${id}`,
    title,
    description: '',
    url: `https://www.comprasestatales.gub.uy/consultas/detalle/id/${id}`,
    publicationDate: null,
    organismo: 'OSE',
    tenderType: 'Compra Directa',
    source: 'ARCE',
  })
  const saved = {
    id: 'opp-saved',
    opportunityId: 'arce|111',
    title: 'Heladeras',
    objectDescription: 'Heladeras',
    status: OpportunityStatus.NUEVA,
    closingDate: null,
    score: 4,
    organismo: 'OSE',
    url: 'https://www.comprasestatales.gub.uy/consultas/detalle/id/111',
  } as unknown as Opportunity
  const others = [tender('111', 'Heladeras'), tender('222', 'Cubiertas')]
  const options = { now, otherOpps: new Map([['arce|111', saved]]) }
  const html = buildDigestHtml([], others, [], [], company, '9 de diciembre', 2, options)
  const text = buildDigestText([], others, [], [], company, '9 de diciembre', 2, options)
  assert.ok(html.includes('/oportunidades/opp-saved?tab=detalle'))
  assert.ok(/Ver en Cribal: \S+\/oportunidades\/opp-saved\?tab=detalle/.test(text))
  // Never the generic list.
  assert.ok(!/\/oportunidades"/.test(html))
  assert.ok(!/Ver en Cribal: \S+\/oportunidades$/m.test(text))
  // The tender without an opportunity: ARCE is its button, no "Ver en Cribal".
  const cubiertas = html.slice(html.indexOf('Cubiertas'))
  assert.ok(/Ver en ARCE →/.test(cubiertas.slice(0, 1200)))
  const block = text.slice(text.indexOf('- Cubiertas'))
  assert.ok(!block.split('\n').slice(0, 4).some((l) => l.includes('Ver en Cribal')))
  assert.ok(block.includes('Ver en ARCE: https://www.comprasestatales.gub.uy/consultas/detalle/id/222'))
  // Only one "Ver en Cribal" in the section (the saved one).
  assert.equal((html.match(/Ver en Cribal →/g) ?? []).length, 1)
})
