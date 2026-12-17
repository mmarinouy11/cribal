// Run with: npm test (ts-node + Node's built-in test runner).

import assert from 'node:assert/strict'
import test from 'node:test'
import { OpportunityStatus, type CompanyConfig, type Opportunity } from '@prisma/client'
import { buildDigestHtml, buildDigestText, buildSubject } from '@/lib/email/digest'
import { shouldSendDigest } from '@/lib/email/digest-rules'
import {
  buildMorningBatches,
  buildMorningHtml,
  buildMorningSubject,
  buildMorningText,
  claimActaNotices,
  type MorningCompany,
} from '@/lib/email/morning'
import { memorySendLog } from '@/lib/email/send-log'
import { actaMissingText, actaNoticeKey, actaResultText, awardResultText, resultRef } from '../notices'

const now = new Date('2026-12-10T12:00:00Z') // Thursday 10/12/2026 09:00 Montevideo

test('digest result lines', () => {
  assert.equal(actaResultText('CD 7044/2026', 4), 'CD 7044/2026 · Se presentaron 4 oferentes')
  assert.equal(actaResultText('CD 7044/2026', 1), 'CD 7044/2026 · Se presentó 1 oferente')
  assert.equal(
    awardResultText('CD 7044/2026', 'ADJUDICADA_PARCIAL', true, 'Ganaste 1 de 3 ítems'),
    'CD 7044/2026 · Adjudicada: ganaste 1 de 3 ítems'
  )
  assert.equal(
    awardResultText('CD 7044/2026', 'ADJUDICADA_TOTAL', true, 'No resultaste adjudicado'),
    'CD 7044/2026 · Adjudicada: no resultaste adjudicado'
  )
  assert.equal(awardResultText('CD 7044/2026', 'DESIERTA', true, 'Llamado desierto'), 'CD 7044/2026 · Desierta')
  // A company that did not bid gets the plain status.
  assert.equal(awardResultText('CD 7044/2026', 'ADJUDICADA_TOTAL', false, 'No resultaste adjudicado'), 'CD 7044/2026 · Adjudicada totalmente')
})

const company = { companyName: 'Visuar Uruguay' } as unknown as CompanyConfig
const closingSoon = {
  id: 'cierra',
  opportunityId: 'arce|2',
  title: 'Heladeras',
  objectDescription: 'Heladeras',
  status: OpportunityStatus.PROCESANDO,
  closingDate: new Date('2026-12-14T11:00:00Z'),
  score: 7,
  organismo: 'OSE',
  url: 'https://www.comprasestatales.gub.uy/consultas/detalle/id/2',
} as unknown as Opportunity
const results = [
  { opportunityId: 'opp-7044', text: 'CD 7044/2026 · Se presentaron 4 oferentes', organismo: 'Corte Electoral' },
  { opportunityId: 'opp-128', text: 'CD 128/2026 · Adjudicada: ganaste 1 de 3 ítems', organismo: null },
]

test('digest "Resultados": after Próximos cierres, html and text; no section when empty', () => {
  const html = buildDigestHtml([], [closingSoon], [], company, '10 de diciembre', { now, results })
  const text = buildDigestText([], [closingSoon], [], company, '10 de diciembre', { now, results })
  for (const body of [html, text]) {
    const iClose = body.search(/PR[ÓO]XIMOS CIERRES/)
    const iRes = body.search(/Resultados \(2\)|RESULTADOS \(2\)/)
    assert.ok(iClose >= 0 && iRes > iClose, `order ${iClose} ${iRes}`)
    assert.ok(body.includes('CD 7044/2026 · Se presentaron 4 oferentes'))
    assert.ok(body.includes('CD 128/2026 · Adjudicada: ganaste 1 de 3 ítems'))
    assert.ok(body.includes('/oportunidades/opp-7044'))
  }
  const empty = buildDigestText([], [closingSoon], [], company, '10 de diciembre', { now, results: [] })
  assert.ok(!/RESULTADOS/.test(empty))
  assert.ok(!/Resultados \(/.test(buildDigestHtml([], [closingSoon], [], company, '10 de diciembre', { now })))
})

test('digest: results alone are worth an e-mail, and the subject counts them', () => {
  const none = { relevant: 0, niches: 0, gestiones: 0, results: 0, closings: [], now }
  assert.deepEqual(shouldSendDigest({ ...none, results: 1 }), { send: true, reasons: ['results'] })
  assert.equal(shouldSendDigest(none).send, false)
  assert.equal(
    buildSubject('Visuar Uruguay', { relevant: 0, closings: 1, gestiones: 0, results: 2 }),
    'Cribal · Visuar Uruguay — 1 cierre próximo · 2 resultados'
  )
})

const notice = { opportunityId: 'opp-7044', ref: 'CD 7044/2026 Corte Electoral', text: actaMissingText(new Date('2026-12-09T12:00:00Z')) }
const visuar: MorningCompany = {
  id: 'visuar',
  name: 'Visuar Uruguay',
  recipients: ['compras@visuar.uy'],
  closings: [],
  gestiones: [],
  actaNotices: [notice],
}

test('morning: the opening-record notice, on business days, alone or with closings', () => {
  assert.equal(
    notice.text,
    'Tu empresa no figura entre los oferentes del acta de apertura (09/12 12:00). Verificá que la oferta se haya cargado en el portal.'
  )
  const [batch] = buildMorningBatches([visuar], now)
  assert.ok(batch)
  assert.equal(buildMorningSubject(batch), 'Cribal · Visuar Uruguay — Tu empresa no figura en un acta de apertura')
  for (const body of [buildMorningHtml(batch, now), buildMorningText(batch, now)]) {
    assert.ok(body.includes('Tu empresa no figura entre los oferentes del acta de apertura (09/12 12:00).'))
    assert.ok(body.includes('CD 7044/2026 Corte Electoral'))
    assert.ok(body.includes('Avisos ·'))
  }
  // Saturday: notices wait for Monday (the job only sends closings on weekends).
  assert.equal(buildMorningBatches([visuar], new Date('2026-12-12T12:00:00Z')).length, 0)
})

test('morning: the notice goes once per recipient and opportunity', async () => {
  const log = memorySendLog()
  const [batch] = buildMorningBatches([visuar], now)
  const first = await claimActaNotices(batch, log, now)
  assert.equal(first.batch?.sections[0].actaNotices.length, 1)
  assert.ok(log.keys.has('compras@visuar.uy|ACTA_MISSING:opp-7044|ONCE'))
  // Next business day: already sent → nothing left, no e-mail.
  const second = await claimActaNotices(batch, log, new Date('2026-12-11T12:00:00Z'))
  assert.equal(second.batch, null)
  // A released claim (failed send) is sent again.
  for (const k of first.claimed) await log.release(k)
  assert.ok((await claimActaNotices(batch, log, now)).batch)
  assert.deepEqual(actaNoticeKey('compras@visuar.uy', 'x'), { recipient: 'compras@visuar.uy', kind: 'ACTA_MISSING:x', day: 'ONCE' })
})

test('MAIL1.4 results: "<Tipo> <número> · <título> · <estado>", the organismo on its own grey line', () => {
  const opp = {
    title: 'PFI - Comparación de precios 32026/2026 - Ministerio de Ganadería, Agricultura y Pesca | Dirección General de Secretaría',
    tenderType: 'Otro',
    organismo: 'Dirección General de Secretaría',
    description: 'Ver adjunto',
    objectDescription: 'Adquisición de semillas forrajeras',
  }
  assert.equal(
    awardResultText(resultRef(opp), 'SIN_EFECTO', false, null),
    'PFI - Comparación de precios 32026/2026 · Adquisición de semillas forrajeras · Sin efecto'
  )
  assert.equal(
    resultRef({ ...opp, title: 'Compra Directa 7044/2026 - Corte Electoral | Corte Electoral', tenderType: 'Compra Directa' }),
    'Compra Directa 7044/2026 · Adquisición de semillas forrajeras'
  )
  const html = buildDigestHtml([], [], [], company, '10 de diciembre', { now, results })
  assert.ok(html.includes('color:#64748b;margin-top:2px;">Corte Electoral</div>'))
  const text = buildDigestText([], [], [], company, '10 de diciembre', { now, results })
  assert.ok(text.includes('- CD 7044/2026 · Se presentaron 4 oferentes\n  Corte Electoral\n'))
})
