import assert from 'node:assert/strict'
import test from 'node:test'
import {
  buildMorningBatches,
  buildMorningHtml,
  buildMorningSubject,
  buildMorningText,
  morningUnsubscribeTarget,
  type MorningClosing,
  type MorningCompany,
} from '../morning'
import { memorySendLog, montevideoDay, sendOnce } from '../send-log'
import { signUnsubscribeToken, verifyUnsubscribeToken } from '../unsubscribe'
import type { GestionItem } from '../gestiones'

// Wednesday 09/12/2026 09:00 in Montevideo (12:00Z).
const now = new Date('2026-12-09T12:00:00Z')
const wall = (iso: string) => new Date(`${iso}:00Z`)

const closing = (id: string, pedido: string, at: string): MorningClosing => ({
  opportunityId: id,
  pedido,
  ref: `CD ${id}/2026 OSE`,
  closingAt: wall(at),
  arceUrl: `https://www.comprasestatales.gub.uy/consultas/detalle/id/${id}`,
})
const gestion = (id: string, title: string, dueAt: string, exclusionary = false): GestionItem => ({
  opportunityId: id,
  ref: `CD ${id}/2026 OSE`,
  title,
  dueAt,
  exclusionary,
})

const visuar: MorningCompany = {
  id: 'visuar',
  name: 'Visuar Uruguay',
  recipients: ['Compras@Visuar.uy', 'socio@estudio.uy'],
  closings: [
    closing('90044', 'Equipos de aire acondicionado', '2026-12-09T12:10'),
    closing('32026', 'Heladeras', '2026-12-09T10:00'),
    // Closed earlier this morning: not listed.
    closing('31000', 'Lavarropas', '2026-12-09T08:30'),
    // Tomorrow: not today's (it is in the digest's "Próximos cierres").
    closing('41000', 'Microondas', '2026-12-10T11:00'),
  ],
  gestiones: [gestion('90044', 'Visita obligatoria', '2026-12-09T15:00', true)],
}
const otra: MorningCompany = {
  id: 'otra',
  name: 'Otra Empresa',
  recipients: ['socio@estudio.uy'],
  closings: [closing('55000', 'Cubiertas', '2026-12-09T16:00')],
  gestiones: [],
}
const nada: MorningCompany = { id: 'nada', name: 'Sin nada', recipients: ['x@nada.uy'], closings: [], gestiones: [] }

test('one e-mail per recipient: what closes today (still open) + gestiones due today, grouped by company', () => {
  const batches = buildMorningBatches([visuar, otra, nada], now)
  assert.deepEqual(batches.map((b) => b.recipient).sort(), ['compras@visuar.uy', 'socio@estudio.uy'])
  const compras = batches.find((b) => b.recipient === 'compras@visuar.uy')
  assert.deepEqual(compras?.sections.map((s) => s.companyName), ['Visuar Uruguay'])
  // Sorted by closing time; the one already closed and tomorrow's are out.
  assert.deepEqual(compras?.sections[0].closings.map((c) => c.opportunityId), ['32026', '90044'])
  assert.equal(compras?.sections[0].gestiones.length, 1)
  // The socio (both companies) gets ONE e-mail with both.
  const socio = batches.find((b) => b.recipient === 'socio@estudio.uy')
  assert.deepEqual(socio?.sections.map((s) => s.companyName), ['Visuar Uruguay', 'Otra Empresa'])
  assert.ok(!batches.some((b) => b.recipient === 'x@nada.uy')) // nothing → no e-mail
})

test('subjects: "Cierran hoy: N llamados", the call when it is one, gestiones only', () => {
  const [compras, socio] = ['compras@visuar.uy', 'socio@estudio.uy'].map((r) => buildMorningBatches([visuar, otra], now).find((b) => b.recipient === r)!)
  assert.equal(buildMorningSubject(compras), 'Cribal · Visuar Uruguay — Cierran hoy: 2 llamados · 1 gestión')
  assert.equal(buildMorningSubject(socio), 'Cribal · 2 empresas — Cierran hoy: 3 llamados · 1 gestión')
  const one = buildMorningBatches([{ ...otra, recipients: ['a@otra.uy'] }], now)[0]
  assert.equal(buildMorningSubject(one), 'Cribal · Otra Empresa — Cierra hoy: Cubiertas')
  const onlyGestion = buildMorningBatches([{ ...visuar, closings: [] }], now)[0]
  assert.equal(buildMorningSubject(onlyGestion), 'Cribal · Visuar Uruguay — Vence hoy: 1 gestión')
  for (const b of [compras, socio, one, onlyGestion]) assert.ok(!/en [01] d[ií]as?/.test(buildMorningSubject(b)))
})

test('weekends: only when something closes that day', () => {
  const saturday = new Date('2026-12-12T12:00:00Z')
  const sat = (c: MorningCompany): MorningCompany => ({
    ...c,
    closings: c.closings.map((x) => ({ ...x, closingAt: wall(`2026-12-12T${x.closingAt.toISOString().slice(11, 16)}`) })),
  })
  assert.equal(buildMorningBatches([{ ...visuar, closings: [] }], saturday).length, 0) // gestiones alone: no
  assert.equal(buildMorningBatches([sat(otra)], saturday).length, 1)
})

test('never two morning e-mails to the same recipient the same day (restarts, manual runs)', async () => {
  const log = memorySendLog()
  const sent: string[] = []
  const run = async () => {
    for (const b of buildMorningBatches([visuar, otra], now)) {
      await sendOnce(log, { recipient: b.recipient, kind: 'MORNING', day: montevideoDay(now) }, async () => {
        sent.push(b.recipient)
      })
    }
  }
  await run()
  await run() // a second run the same day
  assert.deepEqual(sent.sort(), ['compras@visuar.uy', 'socio@estudio.uy'])
  // Case does not make a different recipient.
  assert.equal(await sendOnce(log, { recipient: 'COMPRAS@visuar.uy', kind: 'MORNING', day: montevideoDay(now) }, async () => undefined), 'duplicate')
  // A failed send is released: the next run retries it.
  const failing = memorySendLog()
  await assert.rejects(sendOnce(failing, { recipient: 'a@x.uy', kind: 'MORNING', day: '2026-12-09' }, async () => Promise.reject(new Error('resend down'))))
  assert.equal(await sendOnce(failing, { recipient: 'a@x.uy', kind: 'MORNING', day: '2026-12-09' }, async () => undefined), 'sent')
  // Another day is another e-mail.
  assert.equal(montevideoDay(now), '2026-12-09')
  assert.equal(montevideoDay(new Date('2026-12-10T02:59:00Z')), '2026-12-09') // 23:59 in Montevideo
})

test('body: closing labels with their tone, gestiones, unsubscribe for every company of the e-mail', () => {
  const socio = buildMorningBatches([visuar, otra], now).find((b) => b.recipient === 'socio@estudio.uy')!
  const html = buildMorningHtml(socio, now, 'https://cribal.uy/baja?token=t')
  const text = buildMorningText(socio, now, 'https://cribal.uy/baja?token=t')
  for (const body of [html, text]) {
    assert.ok(body.includes('Cierra hoy · 10:00'))
    assert.ok(body.includes('Visita obligatoria · vence hoy 15:00 · CD 90044/2026 OSE'))
    assert.ok(body.includes('https://cribal.uy/baja?token=t'))
  }
  assert.ok(html.includes('VISUAR URUGUAY') || html.includes('Visuar Uruguay'))
  const target = morningUnsubscribeTarget(socio)
  assert.deepEqual(target, { t: 'digests', companyIds: ['visuar', 'otra'], email: 'socio@estudio.uy' })
  const prev = process.env.NEXTAUTH_SECRET
  process.env.NEXTAUTH_SECRET = 'test-secret'
  try {
    assert.deepEqual(verifyUnsubscribeToken(signUnsubscribeToken(target)), target)
  } finally {
    process.env.NEXTAUTH_SECRET = prev
  }
})
