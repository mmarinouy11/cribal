import { formatWallDate } from '@/lib/dates'
import { formatPrice } from '@/lib/market/format'
import type { PriceBarModel } from '@/lib/market/price-bar'

// One price bar per item block (replaces the aggregated "Inteligencia de
// precios" card): light bar over min–max without outliers, the "Rango habitual"
// band (P25–P75), a strong median mark and a small last-adjudication mark;
// with 1–2 prices only their points. `model.yourPrice` ("Tu precio", MKT2) is
// drawn as a ring above the bar; outside min–max the scale is extended to
// include it and its value is shown at that end.

function when(date: string | null | undefined): string {
  return date ? ` (${formatWallDate(new Date(date))})` : ''
}

export function PriceBar({ model }: { model: PriceBarModel }) {
  const money = (v: number) => formatPrice(v, model.currency)
  return (
    <div className="mt-3 w-full">
      <div className="relative mt-2 h-3 w-full rounded-full bg-[#f1f5f9]">
        {/* The market's min–max (the whole bar unless "Tu precio" extended the scale). */}
        <div
          className="absolute top-0 h-3 rounded-full bg-[#e0f2fe]"
          style={{ left: `${model.range.lowPct}%`, width: `${Math.max(1, model.range.highPct - model.range.lowPct)}%` }}
        />
        {model.band && (
          <div
            className="absolute top-0 h-3 rounded-full bg-[#06b6d4]/70"
            style={{ left: `${model.band.lowPct}%`, width: `${Math.max(2, model.band.highPct - model.band.lowPct)}%` }}
            title={`Rango habitual: ${money(model.band.low)} – ${money(model.band.high)}`}
          />
        )}
        {model.median && (
          <div
            className="absolute -top-1 h-5 w-1 -translate-x-1/2 rounded bg-[#0c1e3c]"
            style={{ left: `${model.median.pct}%` }}
            title={`Mediana: ${money(model.median.value)}`}
            aria-label={`Mediana ${money(model.median.value)}`}
          />
        )}
        {model.last && (
          <div
            className="absolute top-0.5 h-2 w-2 -translate-x-1/2 rounded-full border border-white bg-[#f59e0b]"
            style={{ left: `${model.last.pct}%` }}
            title={`Última adjudicación: ${money(model.last.value)}${when(model.last.date)}`}
            aria-label={`Última adjudicación ${money(model.last.value)}`}
          />
        )}
        {model.points.map((p, i) => (
          <div
            key={i}
            className="absolute top-0.5 h-2 w-2 -translate-x-1/2 rounded-full bg-[#0e7490]"
            style={{ left: `${p.pct}%` }}
            title={`${money(p.value)}${when(p.date)}`}
          />
        ))}
        {model.yourPrice && (
          <div
            className="absolute -top-1.5 h-6 w-3 -translate-x-1/2"
            style={{ left: `${model.yourPrice.pct}%` }}
            title={`Tu precio: ${money(model.yourPrice.value)}${
              model.yourPrice.outside === 'below'
                ? ' (debajo del mínimo del mercado)'
                : model.yourPrice.outside === 'above'
                  ? ' (arriba del máximo del mercado)'
                  : ''
            }`}
            aria-label={`Tu precio ${money(model.yourPrice.value)}`}
            data-testid="your-price-mark"
          >
            <div className="mx-auto h-3 w-3 rounded-full border-2 border-[#7c3aed] bg-white" />
            <div className="mx-auto h-3 w-0.5 bg-[#7c3aed]" />
          </div>
        )}
      </div>
      <div className="mt-1.5 flex justify-between gap-2 text-xs text-[#6b7280]">
        <span className="whitespace-nowrap">
          {model.yourPrice?.outside === 'below' && (
            <span className="font-medium text-[#5b21b6]">Tu precio {money(model.yourPrice.value)} · </span>
          )}
          {model.yourPrice?.outside === 'below' ? `mín. ${money(model.min)}` : money(model.min)}
        </span>
        {model.band && (
          <span className="font-medium text-[#0e7490]">
            Rango habitual: {money(model.band.low)} – {money(model.band.high)}
          </span>
        )}
        <span className="whitespace-nowrap text-right">
          {model.yourPrice?.outside === 'above' ? `máx. ${money(model.max)}` : money(model.max)}
          {model.yourPrice?.outside === 'above' && (
            <span className="font-medium text-[#5b21b6]"> · Tu precio {money(model.yourPrice.value)}</span>
          )}
        </span>
      </div>
    </div>
  )
}
