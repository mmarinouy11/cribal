// PAG1.2: client of the Banco Central del Uruguay exchange-rate web service
// (public, SOAP 1.1, namespace "Cotiza"):
//   POST https://cotizaciones.bcu.gub.uy/wscotizaciones/servlet/awsbcucotizaciones
//     <cot:wsbcucotizaciones.Execute><cot:Entrada>
//       <cot:Moneda><cot:item>2225</cot:item></cot:Moneda>
//       <cot:FechaDesde>YYYY-MM-DD</cot:FechaDesde><cot:FechaHasta>YYYY-MM-DD</cot:FechaHasta>
//       <cot:Grupo>0</cot:Grupo>
//     </cot:Entrada></cot:wsbcucotizaciones.Execute>
//   → <Salida><respuestastatus><status>1</status><codigoerror>0</codigoerror><mensaje/></respuestastatus>
//       <datoscotizaciones><datoscotizaciones.dato>
//         <Fecha>2026-12-17</Fecha><Moneda>2225</Moneda><Nombre>DLS. USA BILLETE</Nombre>
//         <CodigoISO>DLS.</CodigoISO><Emisor>ESTADOS UNIDOS</Emisor>
//         <TCC>41.572000</TCC><TCV>41.572000</TCV><ArbAct>1.000000</ArbAct><FormaArbitrar>0</FormaArbitrar>
//       </datoscotizaciones.dato>…</datoscotizaciones></Salida>
//   One <dato> per business day in the range (none for weekends / holidays).
//   status 0 + codigoerror/mensaje on error (e.g. no quotes in the range).
//   POST …/awsultimocierre  <cot:wsultimocierre.Execute/>  → <Salida><Fecha>YYYY-MM-DD</Fecha></Salida>:
//   the last business day with published quotes.
//   POST …/awsbcumonedas  <cot:wsbcumonedas.Execute><cot:Entrada><cot:Grupo>0</cot:Grupo></cot:Entrada>…
//   → <Salida><wsmonedasout.Linea><Codigo>2225</Codigo><Nombre>DLS. USA BILLETE</Nombre>…: the series offered.
// Verified against the live service on 2026-12-18: SOAPAction
// "Cotizaaction/<SERVICE>.Execute" (e.g. AWSBCUCOTIZACIONES), the response above
// (2225 publishes TCC = TCV: a single interbank fixing), last closing 2026-12-17.
// awsbcumonedas (Grupo 0) lists 40 codes, e.g. 2222 DOLAR USA, 2224 DLS. USA
// CABLE, 2225 DLS. USA BILLETE, 2230 DLS.PROMED.FONDO, 1111 EURO, 1000 REAL,
// 500 PESO ARGENTINO, 9800 UNIDAD INDEXADA, 9700 UNIDAD PREVISIONAL.
// Parsing is namespace-agnostic and dependency-free. `fetch` is injectable (tests).

import type { FxSeries } from './series'

export const BCU_BASE = 'https://cotizaciones.bcu.gub.uy/wscotizaciones/servlet'

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>

export interface BcuQuote {
  /** "YYYY-MM-DD". */
  date: string
  code: number
  name: string
  iso: string
  issuer: string
  buy: number
  sell: number
}

export class BcuError extends Error {}

function envelope(body: string): string {
  return `<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:cot="Cotiza"><soapenv:Header/><soapenv:Body>${body}</soapenv:Body></soapenv:Envelope>`
}

/** Every <tag>…</tag> (any namespace prefix), innermost text. */
export function xmlValues(xml: string, tag: string): string[] {
  const re = new RegExp(`<(?:[\\w-]+:)?${tag.replace('.', '\\.')}(?:\\s[^>]*)?>([\\s\\S]*?)</(?:[\\w-]+:)?${tag.replace('.', '\\.')}>`, 'g')
  const out: string[] = []
  for (let m = re.exec(xml); m; m = re.exec(xml)) out.push(m[1].trim())
  return out
}

function first(xml: string, tag: string): string {
  return xmlValues(xml, tag)[0] ?? ''
}

function number(value: string): number {
  const n = Number(value.replace(',', '.'))
  return Number.isFinite(n) ? n : Number.NaN
}

/** The quotes of a cotizaciones response; throws BcuError when the service reports an error. */
export function parseQuotes(xml: string): BcuQuote[] {
  const status = first(xml, 'status')
  const items = xmlValues(xml, 'datoscotizaciones.dato')
  if (status && status !== '1' && items.length === 0) {
    throw new BcuError(`BCU respondió status=${status} codigoerror=${first(xml, 'codigoerror')} ${first(xml, 'mensaje')}`.trim())
  }
  return items
    .map((item) => ({
      date: first(item, 'Fecha').slice(0, 10),
      code: Number(first(item, 'Moneda')),
      name: first(item, 'Nombre'),
      iso: first(item, 'CodigoISO'),
      issuer: first(item, 'Emisor'),
      buy: number(first(item, 'TCC')),
      sell: number(first(item, 'TCV')),
    }))
    .filter((q) => /^\d{4}-\d{2}-\d{2}$/.test(q.date) && Number.isFinite(q.buy) && Number.isFinite(q.sell))
}

export interface BcuClient {
  /** Quotes of one currency code between two days (inclusive), "YYYY-MM-DD". */
  quotes(code: number, from: string, to: string): Promise<BcuQuote[]>
  /** The last business day with published quotes. */
  lastClosingDate(): Promise<string>
  /** The currencies offered (code → name). */
  currencies(): Promise<{ code: number; name: string }[]>
}

export function bcuClient(fetchImpl: FetchLike = fetch, base: string = BCU_BASE): BcuClient {
  async function call(service: string, body: string): Promise<string> {
    const response = await fetchImpl(`${base}/${service}`, {
      method: 'POST',
      headers: { 'Content-Type': 'text/xml; charset=utf-8', SOAPAction: `Cotizaaction/${service.toUpperCase()}.Execute` },
      body: envelope(body),
      signal: AbortSignal.timeout(20_000),
    })
    const text = await response.text()
    if (!response.ok) throw new BcuError(`BCU ${service} HTTP ${response.status}: ${text.slice(0, 500)}`)
    if (/<(?:\w+:)?Fault\b/.test(text)) throw new BcuError(`BCU ${service} SOAP Fault: ${first(text, 'faultstring') || text.slice(0, 500)}`)
    return text
  }
  return {
    async quotes(code, from, to) {
      const xml = await call(
        'awsbcucotizaciones',
        `<cot:wsbcucotizaciones.Execute><cot:Entrada><cot:Moneda><cot:item>${code}</cot:item></cot:Moneda><cot:FechaDesde>${from}</cot:FechaDesde><cot:FechaHasta>${to}</cot:FechaHasta><cot:Grupo>0</cot:Grupo></cot:Entrada></cot:wsbcucotizaciones.Execute>`
      )
      return parseQuotes(xml).filter((q) => q.code === code)
    },
    async lastClosingDate() {
      const xml = await call('awsultimocierre', '<cot:wsultimocierre.Execute/>')
      const date = first(xml, 'Fecha').slice(0, 10)
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new BcuError(`BCU awsultimocierre sin fecha: ${xml.slice(0, 300)}`)
      return date
    },
    async currencies() {
      const xml = await call('awsbcumonedas', '<cot:wsbcumonedas.Execute><cot:Entrada><cot:Grupo>0</cot:Grupo></cot:Entrada></cot:wsbcumonedas.Execute>')
      const lines = xmlValues(xml, 'wsmonedasout.Linea')
      return lines.map((l) => ({ code: Number(first(l, 'Codigo')), name: first(l, 'Nombre') })).filter((c) => Number.isFinite(c.code))
    },
  }
}

/** The rate of a series in a quote (buy or sell). */
export function seriesRate(quote: BcuQuote, series: FxSeries): number {
  return series.field === 'TCC' ? quote.buy : quote.sell
}
