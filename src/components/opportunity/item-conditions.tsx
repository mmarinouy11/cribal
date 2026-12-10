import { cn } from '@/lib/cn'
import { itemConditions } from '@/lib/market/constraints'

/**
 * An item's characteristics as readable conditions ("Potencia ≥ 1.200 W ·
 * Capacidad del deposito 20–32 L · Tipo: polvo y liquidos"). "Sin
 * restricciones" and empty values say nothing about the item: hidden behind
 * "ver todas (N)" (native <details>, works in server components). Used by the
 * items table, the Mercado blocks and "Mi cotización".
 */
export function ItemConditionsText({
  characteristics,
  className,
}: {
  characteristics: Record<string, string> | undefined
  className?: string
}) {
  const { shown, hidden } = itemConditions(characteristics)
  if (shown.length === 0 && hidden.length === 0) return null
  return (
    <div className={cn('text-xs text-[#94a3b8]', className)}>
      {shown.length > 0 && <span>{shown.join(' · ')}</span>}
      {hidden.length > 0 && (
        <details className="mt-0.5">
          <summary className="cursor-pointer text-[#0e7490] hover:underline">
            ver todas ({shown.length + hidden.length})
          </summary>
          <ul className="mt-1 space-y-0.5">
            {[...shown, ...hidden].map((text) => (
              <li key={text}>{text}</li>
            ))}
          </ul>
        </details>
      )}
    </div>
  )
}
