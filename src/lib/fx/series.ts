// PAG1.2: which BCU quote a series name means. The BCU web service
// (bcu-client.ts) quotes each currency by a numeric code (Moneda) with a buy
// (TCC, "tipo de cambio comprador") and a sell (TCV) rate.
//   2225 = "DLS. USA BILLETE": the interbank US dollar (one daily fixing, TCC = TCV).
//   Others offered: 2222 DOLAR USA, 2224 DLS. USA CABLE, 2230 DLS.PROMED.FONDO.
// BILLING_FX_SERIES picks the series (default USD_INTERBANK_BUY); a raw
// "BCU:<code>:<TCC|TCV>" is accepted too.

export interface FxSeries {
  name: string
  /** BCU currency code (Moneda). */
  bcuCode: number
  field: 'TCC' | 'TCV'
}

export const FX_SERIES: Readonly<Record<string, FxSeries>> = {
  USD_INTERBANK_BUY: { name: 'USD_INTERBANK_BUY', bcuCode: 2225, field: 'TCC' },
  USD_INTERBANK_SELL: { name: 'USD_INTERBANK_SELL', bcuCode: 2225, field: 'TCV' },
}

export const DEFAULT_FX_SERIES = 'USD_INTERBANK_BUY'

export function fxSeries(name: string | undefined = process.env.BILLING_FX_SERIES): FxSeries {
  const key = (name ?? '').trim() || DEFAULT_FX_SERIES
  const known = FX_SERIES[key.toUpperCase()]
  if (known) return known
  const m = /^BCU:(\d+):(TCC|TCV)$/i.exec(key)
  if (m) return { name: `BCU:${m[1]}:${m[2].toUpperCase()}`, bcuCode: Number(m[1]), field: m[2].toUpperCase() as 'TCC' | 'TCV' }
  return FX_SERIES[DEFAULT_FX_SERIES]
}
