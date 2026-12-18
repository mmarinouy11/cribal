// Run with: npm test (ts-node + Node's built-in test runner).

import assert from 'node:assert/strict'
import test from 'node:test'
import { bcuClient, BcuError, parseQuotes, seriesRate, type BcuClient, type BcuQuote } from '../bcu-client'
import { changePct, currentRateDecision, fxMaxChangePct, getCurrentRate, rateAgeDays, screenRates, type RateStore, type StoredRate } from '../rates'
import { fxSeries } from '../series'
import { minusDays, runFxJob } from '../job'

const SAMPLE = `<?xml version="1.0" encoding="utf-8"?><SOAP-ENV:Envelope xmlns:SOAP-ENV="http://schemas.xmlsoap.org/soap/envelope/"><SOAP-ENV:Body>
<wsbcucotizaciones.ExecuteResponse xmlns="Cotiza"><Salida>
<respuestastatus><status>1</status><codigoerror>0</codigoerror><mensaje></mensaje></respuestastatus>
<datoscotizaciones>
<datoscotizaciones.dato><Fecha>2026-12-15</Fecha><Moneda>2225</Moneda><Nombre>DLS. USA BILLETE</Nombre><CodigoISO>DLS.</CodigoISO><Emisor>ESTADOS UNIDOS</Emisor><TCC>43.401</TCC><TCV>43.401</TCV><ArbAct>1</ArbAct><FormaArbitrar>0</FormaArbitrar></datoscotizaciones.dato>
<datoscotizaciones.dato><Fecha>2026-12-16</Fecha><Moneda>2225</Moneda><Nombre>DLS. USA BILLETE</Nombre><CodigoISO>DLS.</CodigoISO><Emisor>ESTADOS UNIDOS</Emisor><TCC>43.512</TCC><TCV>43.6</TCV><ArbAct>1</ArbAct><FormaArbitrar>0</FormaArbitrar></datoscotizaciones.dato>
</datoscotizaciones></Salida></wsbcucotizaciones.ExecuteResponse></SOAP-ENV:Body></SOAP-ENV:Envelope>`

test('BCU: a cotizaciones response parses into dated quotes (buy TCC, sell TCV)', () => {
  const quotes = parseQuotes(SAMPLE)
  assert.equal(quotes.length, 2)
  assert.deepEqual(quotes[1], { date: '2026-12-16', code: 2225, name: 'DLS. USA BILLETE', iso: 'DLS.', issuer: 'ESTADOS UNIDOS', buy: 43.512, sell: 43.6 })
  assert.equal(seriesRate(quotes[1], fxSeries('USD_INTERBANK_BUY')), 43.512)
  assert.equal(seriesRate(quotes[1], fxSeries('USD_INTERBANK_SELL')), 43.6)
})

test('BCU: an error status throws; a SOAP request goes to the servlet with the Cotiza action', async () => {
  assert.throws(
    () => parseQuotes('<Salida><respuestastatus><status>0</status><codigoerror>100</codigoerror><mensaje>No existen cotizaciones</mensaje></respuestastatus></Salida>'),
    BcuError
  )
  const calls: { url: string; init?: RequestInit }[] = []
  const client = bcuClient(async (url, init) => {
    calls.push({ url, init })
    return new Response(SAMPLE, { status: 200 })
  })
  const quotes = await client.quotes(2225, '2026-12-10', '2026-12-16')
  assert.equal(quotes.length, 2)
  assert.equal(calls[0].url, 'https://cotizaciones.bcu.gub.uy/wscotizaciones/servlet/awsbcucotizaciones')
  assert.equal((calls[0].init?.headers as Record<string, string>).SOAPAction, 'Cotizaaction/AWSBCUCOTIZACIONES.Execute')
  assert.match(String(calls[0].init?.body), /<cot:item>2225<\/cot:item>.*<cot:FechaDesde>2026-12-10<\/cot:FechaDesde>/)
})

test('series: default interbank buy; BILLING_FX_SERIES picks another or a raw BCU code', () => {
  assert.deepEqual(fxSeries(undefined), { name: 'USD_INTERBANK_BUY', bcuCode: 2225, field: 'TCC' })
  assert.equal(fxSeries('usd_interbank_sell').field, 'TCV')
  assert.deepEqual(fxSeries('BCU:2224:tcv'), { name: 'BCU:2224:TCV', bcuCode: 2224, field: 'TCV' })
  assert.equal(fxSeries('nonsense').name, 'USD_INTERBANK_BUY')
})

// 2026-12-17 10:00 Montevideo.
const NOW = new Date('2026-12-17T13:00:00Z')
const rate = (date: string, value = 43.512): StoredRate => ({ date, rate: value, series: 'USD_INTERBANK_BUY' })

test('current rate: usable up to 5 calendar days old; older or none → no rate', () => {
  assert.equal(rateAgeDays('2026-12-16', NOW), 1)
  assert.deepEqual(currentRateDecision(rate('2026-12-16'), NOW, 5), { ok: true, rate: rate('2026-12-16') })
  // A long weekend: Friday's quote on Wednesday is still fine.
  assert.equal(currentRateDecision(rate('2026-12-12'), NOW, 5).ok, true)
  assert.deepEqual(currentRateDecision(rate('2026-12-11'), NOW, 5), { ok: false, reason: 'stale', last: rate('2026-12-11') })
  assert.deepEqual(currentRateDecision(null, NOW, 5), { ok: false, reason: 'none', last: null })
})

function memoryStore(initial: StoredRate[] = []): RateStore & { rows: StoredRate[] } {
  const rows = [...initial]
  return {
    rows,
    async latest(series) {
      return rows.filter((r) => r.series === series).sort((a, b) => (a.date < b.date ? 1 : -1))[0] ?? null
    },
    async save(rates) {
      for (const r of rates) {
        const i = rows.findIndex((x) => x.date === r.date && x.series === r.series)
        if (i >= 0) rows[i] = r
        else rows.push(r)
      }
      return rates.length
    },
  }
}

function quote(date: string, buy: number): BcuQuote {
  return { date, code: 2225, name: 'DLS. USA BILLETE', iso: 'USD', issuer: 'INTERBANCARIO', buy, sell: buy }
}

function flakyClient(failures: number, quotes: BcuQuote[]): BcuClient & { attempts: number } {
  const state = {
    attempts: 0,
    async lastClosingDate() {
      state.attempts++
      if (state.attempts <= failures) throw new Error('ECONNRESET')
      return '2026-12-16'
    },
    async quotes() {
      return quotes
    },
    async currencies() {
      return []
    },
  }
  return state
}

test('daily job: stores the published days idempotently, retrying with waits', async () => {
  const store = memoryStore()
  const waits: number[] = []
  const client = flakyClient(2, [quote('2026-12-15', 43.401), quote('2026-12-16', 43.512)])
  const deps = { client, store, series: fxSeries(), waits: [30_000, 120_000], sleep: async (ms: number) => void waits.push(ms) }
  const result = await runFxJob(deps)
  assert.equal(result.ok, true)
  assert.deepEqual(result.saved, rate('2026-12-16'))
  assert.deepEqual(waits, [30_000, 120_000])
  assert.equal(client.attempts, 3)
  // Run again: same rows, no duplicates.
  await runFxJob({ ...deps, client: flakyClient(0, [quote('2026-12-16', 43.512)]) })
  assert.equal(store.rows.length, 2)
  assert.equal(minusDays('2026-12-16', 6), '2026-12-10')
})

test('fallback: today fails 3 times → the last stored rate is used; older than 5 days → none', async () => {
  const store = memoryStore([rate('2026-12-15', 43.401)])
  const failing = { client: flakyClient(9, []), store, series: fxSeries(), waits: [1, 1], sleep: async () => undefined }
  const result = await runFxJob(failing)
  assert.equal(result.ok, false)
  assert.match(result.error ?? '', /ECONNRESET/)
  const current = await getCurrentRate({ now: NOW, store, alert: false })
  assert.deepEqual(current, { ok: true, rate: rate('2026-12-15', 43.401) })

  const old = memoryStore([rate('2026-12-10', 43.1)])
  const stale = await getCurrentRate({ now: NOW, store: old, alert: false })
  assert.equal(stale.ok, false)
  assert.equal(stale.ok === false && stale.reason, 'stale')
})

test('suspicious rate: 415.72 after 41.572 is not stored nor used, and the admin gets both values', async () => {
  const store = memoryStore([rate('2026-12-17', 41.572)])
  const alerts: string[] = []
  const result = await runFxJob({
    client: flakyClient(0, [quote('2026-12-17', 41.572), quote('2026-12-18', 415.72)]),
    store,
    series: fxSeries(),
    waits: [],
    sleep: async () => undefined,
    maxChangePct: 10,
    alertSuspicious: async (i) => void alerts.push(`${i.previous.rate} → ${i.rate.rate} (${i.pct.toFixed(0)}%)`),
  })
  assert.equal(result.ok, true)
  assert.deepEqual(result.saved, rate('2026-12-17', 41.572))
  assert.equal(result.rejected.length, 1)
  assert.deepEqual(alerts, ['41.572 → 415.72 (900%)'])
  assert.equal(store.rows.some((r) => r.rate === 415.72), false)
  const current = await getCurrentRate({ now: new Date('2026-12-18T13:00:00Z'), store, alert: false })
  assert.deepEqual(current, { ok: true, rate: rate('2026-12-17', 41.572) })
})

test('a 3% move is stored and used; the cap is configurable (default 10%)', async () => {
  const store = memoryStore([rate('2026-12-17', 41.572)])
  const alerts: string[] = []
  await runFxJob({
    client: flakyClient(0, [quote('2026-12-18', 42.819)]),
    store,
    series: fxSeries(),
    waits: [],
    sleep: async () => undefined,
    maxChangePct: 10,
    alertSuspicious: async (i) => void alerts.push(String(i.rate.rate)),
  })
  assert.deepEqual(alerts, [])
  const current = await getCurrentRate({ now: new Date('2026-12-18T13:00:00Z'), store, alert: false })
  assert.deepEqual(current, { ok: true, rate: rate('2026-12-18', 42.819) })
  assert.equal(Math.round(changePct(41.572, 42.819) * 10) / 10, 3)
  assert.equal(fxMaxChangePct({}), 10)
  assert.equal(fxMaxChangePct({ BILLING_FX_MAX_CHANGE_PCT: '15' }), 15)
  // Each rate is compared with the last accepted one: a bad day in the middle does not poison the next.
  const screened = screenRates(rate('2026-12-15', 41.8), [rate('2026-12-16', 4.18), rate('2026-12-17', 41.6)], 10)
  assert.deepEqual(screened.accepted.map((r) => r.rate), [41.6])
  assert.deepEqual(screened.rejected.map((r) => r.rate.rate), [4.18])
})
