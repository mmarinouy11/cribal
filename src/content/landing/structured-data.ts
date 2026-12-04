import { SITE_URL } from './site'
import type { Plan } from './pricing'

// Structured data: Organization + SoftwareApplication with offers derived from the
// pricing config. No ratings and no reviews (nothing to substantiate them). Every
// offer is paid (the free trial is not a plan): price = the monthly USD amount.

export function planOffer(plan: Plan) {
  return {
    '@type': 'Offer',
    name: plan.name,
    price: plan.monthlyUsd.toString(),
    priceCurrency: 'USD',
    category: plan.audience === 'empresa' ? 'empresa' : 'socio',
    url: `${SITE_URL}/precios`,
  }
}
