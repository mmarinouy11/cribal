import type { LineMatch } from './constraints'

// How an award line's match with the item's conditions is told in the Mercado
// tab. Pure, unit-tested.

/**
 * "No informa las condiciones del pliego" (nothing reported nor inferred), or
 * "Cumple N de M condiciones verificables · K según lo ofrecido"; null when the
 * item has no conditions. A line that fails shows its reasons instead (failures).
 */
export function matchSummaryText(match: LineMatch | undefined): string | null {
  if (!match || match.total === 0) return null
  const verifiable = match.verifiable ?? match.met
  if (verifiable === 0) return 'No informa las condiciones del pliego'
  const inferred = match.inferred ?? 0
  const base = `Cumple ${match.met} de ${verifiable} ${verifiable === 1 ? 'condición verificable' : 'condiciones verificables'}`
  return inferred > 0 ? `${base} · ${inferred} según lo ofrecido` : base
}

/** The tooltip: one line per condition ("Potencia ≥ 1.200 W — no cumple (1.000 W, según lo ofrecido)"). */
export function matchTooltip(match: LineMatch | undefined): string | undefined {
  if (!match?.checks?.length) return undefined
  return match.checks
    .map((c) => {
      // "Potencia ≥ 1.200 W", "Capacidad 3–19 L", but "Tipo: polvo y liquidos".
      const head = /^[≥≤<>\d]/.test(c.condition) ? `${c.label} ${c.condition}` : `${c.label}: ${c.condition}`
      if (c.status === 'no-data') return `${head} — sin dato`
      const value = `${c.value ?? ''}${c.inferred ? ', según lo ofrecido' : ''}`
      return `${head} — ${c.status === 'met' ? 'cumple' : 'no cumple'} (${value})`
    })
    .join('\n')
}
