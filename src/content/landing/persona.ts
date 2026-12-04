// Home page variant by visitor origin. Neutral by default (empresa first);
// "socio" for visitors coming for studios / accountants: ?para=estudios, or a
// utm_campaign that mentions "estudio" or "contador". Pure so it is unit-tested.

export type Persona = 'neutral' | 'socio'

export type SearchParams = Record<string, string | string[] | undefined>

function first(value: string | string[] | undefined): string {
  return (Array.isArray(value) ? value[0] : value) ?? ''
}

export function resolvePersona(searchParams: SearchParams | undefined): Persona {
  if (!searchParams) return 'neutral'
  if (first(searchParams.para).trim().toLowerCase() === 'estudios') return 'socio'
  const campaign = first(searchParams.utm_campaign).toLowerCase()
  if (campaign.includes('estudio') || campaign.includes('contador')) return 'socio'
  return 'neutral'
}

/** Two audience items in display order: empresa first unless the variant is socio. */
export function orderByPersona<T>(persona: Persona, items: { empresa: T; socio: T }): [T, T] {
  return persona === 'socio' ? [items.socio, items.empresa] : [items.empresa, items.socio]
}
