import type { NormalizedTender } from './normalizer'
import { compileTerms, findTerm, matchTokens } from '@/lib/text/keyword-match'
import { applicableExclusion, tenderMatchText, type TenderMatchData } from './match-text'
import { directPurchaseNamedSupplier, NAMED_SUPPLIER_REASON } from './named-supplier'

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
export const LICENSE_ONLY_SIGNALS: string[] = [
  'licencia',
  'renovación',
  'suscripción',
  'mantenimiento correctivo',
  'soporte de producto',
]

// Context signals that indicate a broader scope worth keeping.
export const BROADER_SCOPE_SIGNALS: string[] = [
  'servicio gestionado',
  'migración',
  'implementación',
  'integración',
  'soporte técnico',
]

/** filterReason prefix of a direct purchase addressed to a named supplier (CRIBA2.4). */
export const NAMED_SUPPLIER_PREFIX = 'Compra directa a proveedor determinado:'

/** filterReason prefix of a call dropped by the company's own exclusions. */
export const COMPANY_EXCLUSION_PREFIX = 'Exclusión de Configuración:'

export interface ExclusionFilterResult {
  passed: NormalizedTender[]
  rejected: { tender: NormalizedTender; reason: string }[]
}

/**
 * Filter out direct purchases addressed to a named supplier (named-supplier.ts),
 * generic noise (hardware, vehicles, medical supplies, …) and specifically
 * excluded products.
 *
 * The base exclusion list is generic noise for most service companies, but it
 * must not fight a company's own focus: any base term that appears in the
 * company's relevant keywords is dropped from the exclusion set (e.g. a printer
 * reseller whose relevant keyword is "impresora" keeps printer tenders).
 *
 * After base exclusions, the special product logic applies: an excluded product
 * is only rejected when the context is license/renewal-only and there is no
 * broader managed-service/implementation/integration scope.
 *
 * CRIBA2: searched in the same text as the keywords (object + item names, never
 * the buyer). An exclusion found only in an item does not drop a call whose
 * object matches a company keyword (see applicableExclusion).
 *
 * CRIBA2.1: the company's own "Keywords excluidas" (Configuración →
 * Filtros, CompanyConfig.excludedKeywords) apply too, with the same matcher
 * and the same item rule. Unlike the base list they are not dropped when they
 * overlap a keyword: the company wrote them on purpose ("pan rallado" for a
 * bakery whose keyword is "pan").
 */
export function filterExclusions(
  tenders: NormalizedTender[],
  excludedProducts: string[],
  relevantKeywords: string[] = [],
  itemsByTenderId: Map<string, TenderMatchData> = new Map(),
  companyExclusions: string[] = []
): ExclusionFilterResult {
  // Same token matcher as the keyword filter (CRIBA2): accent-insensitive, whole
  // words, so "construcción" never excludes "reconstrucción".
  const keywords = compileTerms(relevantKeywords)
  const relevantTokens = relevantKeywords.map(matchTokens)
  const baseExclusions = compileTerms(BASE_EXCLUSION_KEYWORDS).filter(
    // Do not exclude a term the company explicitly marked relevant.
    (exclusion) => !relevantTokens.some((keyword) => findTerm([exclusion], keyword) !== null)
  )
  const ownExclusions = compileTerms(companyExclusions)
  const products = compileTerms(excludedProducts)
  const broaderScope = compileTerms(BROADER_SCOPE_SIGNALS)
  const licenseOnly = compileTerms(LICENSE_ONLY_SIGNALS)

  const passed: NormalizedTender[] = []
  const rejected: { tender: NormalizedTender; reason: string }[] = []

  for (const tender of tenders) {
    const text = tenderMatchText(tender, itemsByTenderId.get(tender.tenderId))
    const haystack = [...text.object, ...text.items.flatMap((item) => ['#', ...item])]

    // 0. A direct purchase addressed to a named supplier (CRIBA2.4): nobody else can win it.
    const namedSupplier = directPurchaseNamedSupplier(tender.tenderType, text)
    if (namedSupplier) {
      console.log(`[CRIBAL][EXCLUSIONES] excluded reason=${NAMED_SUPPLIER_REASON} arceId=${tender.tenderId} match="${namedSupplier}"`)
      rejected.push({ tender, reason: `${NAMED_SUPPLIER_PREFIX} "${namedSupplier}"` })
      continue
    }

    // 1. Base exclusion keywords.
    const matchedExclusion = applicableExclusion(baseExclusions, keywords, text)
    if (matchedExclusion) {
      rejected.push({
        tender,
        reason: `Exclusión por palabra clave: "${matchedExclusion.term}"`,
      })
      continue
    }

    // 1b. The company's own exclusions.
    const matchedOwn = applicableExclusion(ownExclusions, keywords, text)
    if (matchedOwn) {
      rejected.push({ tender, reason: `${COMPANY_EXCLUSION_PREFIX} "${matchedOwn.term}"` })
      continue
    }

    // 2. Excluded product special logic.
    const matchedProduct = applicableExclusion(products, keywords, text)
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
