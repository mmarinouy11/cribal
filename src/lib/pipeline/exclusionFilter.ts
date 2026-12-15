import type { NormalizedTender } from './normalizer'
import { compileTerms, findTerm, matchTokens } from '@/lib/text/keyword-match'

// Base exclusion keywords: reject if ANY of these appear in title + description.
export const BASE_EXCLUSION_KEYWORDS: string[] = [
  // Hardware / Devices
  'notebook',
  'laptop',
  'computadora personal',
  'impresora',
  'scanner',
  'switch de red',
  'router',
  'access point',
  'rack',
  'equipamiento de red',
  'equipamiento para redes',
  // Non-IT
  'retroexcavadora',
  'camión',
  'camioneta',
  'vehículo',
  'cantina',
  'jardinería',
  'podas',
  'pasajes',
  'material médico',
  'quirúrgico',
  'alarma kidde',
]

// Context signals that make an excluded-product mention a license-only purchase.
const LICENSE_ONLY_SIGNALS: string[] = [
  'licencia',
  'renovación',
  'suscripción',
  'mantenimiento correctivo',
  'soporte de producto',
]

// Context signals that indicate a broader scope worth keeping.
const BROADER_SCOPE_SIGNALS: string[] = [
  'servicio gestionado',
  'migración',
  'implementación',
  'integración',
  'soporte técnico',
]

export interface ExclusionFilterResult {
  passed: NormalizedTender[]
  rejected: { tender: NormalizedTender; reason: string }[]
}

/**
 * Filter out generic noise (hardware, vehicles, medical supplies, …) and
 * specifically excluded products.
 *
 * The base exclusion list is generic noise for most service companies, but it
 * must not fight a company's own focus: any base term that appears in the
 * company's relevant keywords is dropped from the exclusion set (e.g. a printer
 * reseller whose relevant keyword is "impresora" keeps printer tenders).
 *
 * After base exclusions, the special product logic applies: an excluded product
 * is only rejected when the context is license/renewal-only and there is no
 * broader managed-service/implementation/integration scope.
 */
export function filterExclusions(
  tenders: NormalizedTender[],
  excludedProducts: string[],
  relevantKeywords: string[] = []
): ExclusionFilterResult {
  // Same token matcher as the keyword filter (CRIBA2): accent-insensitive, whole
  // words, so "construcción" never excludes "reconstrucción".
  const relevantTokens = relevantKeywords.map(matchTokens)
  const baseExclusions = compileTerms(BASE_EXCLUSION_KEYWORDS).filter(
    // Do not exclude a term the company explicitly marked relevant.
    (exclusion) => !relevantTokens.some((keyword) => findTerm([exclusion], keyword) !== null)
  )
  const products = compileTerms(excludedProducts)
  const broaderScope = compileTerms(BROADER_SCOPE_SIGNALS)
  const licenseOnly = compileTerms(LICENSE_ONLY_SIGNALS)

  const passed: NormalizedTender[] = []
  const rejected: { tender: NormalizedTender; reason: string }[] = []

  for (const tender of tenders) {
    const haystack = matchTokens(`${tender.title} ${tender.description}`)

    // 1. Base exclusion keywords.
    const matchedExclusion = findTerm(baseExclusions, haystack)
    if (matchedExclusion) {
      rejected.push({
        tender,
        reason: `Exclusión por palabra clave: "${matchedExclusion.term}"`,
      })
      continue
    }

    // 2. Excluded product special logic.
    const matchedProduct = findTerm(products, haystack)
    if (matchedProduct) {
      const hasBroaderScope = findTerm(broaderScope, haystack) !== null
      const hasLicenseOnly = findTerm(licenseOnly, haystack) !== null

      // Reject only when the scope is license-only and there is no broader scope.
      if (hasLicenseOnly && !hasBroaderScope) {
        rejected.push({
          tender,
          reason: `Producto excluido "${matchedProduct.term}" solo en contexto de licencia/renovación`,
        })
        continue
      }
    }

    passed.push(tender)
  }

  console.log(
    `[CRIBAL][EXCLUSIONES] ${tenders.length} → ${passed.length} items tras filtro de exclusiones`
  )

  return { passed, rejected }
}
