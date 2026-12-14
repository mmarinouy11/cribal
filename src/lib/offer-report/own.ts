// MKT3b: which column of the offers report is the company. The report names
// each offerer by its razón social as SICE writes it ("TENARAI TECHNOLOGIES
// S.A."); the company profile has its own spelling ("Tenarai Technologies
// S.A."). Both are compared reduced to their core: uppercase, no accents, no
// dots or commas, without the trailing legal form. Pure, unit-tested.

// Trailing legal forms, longest first; written with spaces between letters too.
const LEGAL_SUFFIXES = [
  'SOCIEDAD ANONIMA SIMPLIFICADA',
  'SOCIEDAD DE RESPONSABILIDAD LIMITADA',
  'SOCIEDAD ANONIMA',
  'S A S',
  'S R L',
  'S A',
  'SAS',
  'SRL',
  'SA',
  'LTDA',
  'LIMITADA',
]

/** "Tenarai Technologies S.A." → "TENARAI TECHNOLOGIES"; "A T S.A.S" → "A T". */
export function normalizeSupplierName(name: string | null | undefined): string {
  if (!name) return ''
  let core = name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toUpperCase()
    .replace(/[.,;]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  for (let changed = true; changed; ) {
    changed = false
    for (const suffix of LEGAL_SUFFIXES) {
      if (core.length > suffix.length && core.endsWith(` ${suffix}`)) {
        core = core.slice(0, -suffix.length - 1).trim()
        changed = true
        break
      }
    }
  }
  return core
}

export type OwnSupplierMatch =
  /** One supplier of the report is clearly the company. */
  | { kind: 'match'; supplierName: string }
  /** No supplier matches (or no razón social in the profile): ask. */
  | { kind: 'none' }
  /** More than one supplier matches: ask among them. */
  | { kind: 'ambiguous'; candidates: string[] }

/** The report's supplier that is the company, by its profile's razón social. */
export function matchOwnSupplier(legalName: string | null | undefined, supplierNames: readonly string[]): OwnSupplierMatch {
  const own = normalizeSupplierName(legalName)
  if (!own) return { kind: 'none' }
  const candidates = [...new Set(supplierNames)].filter((s) => normalizeSupplierName(s) === own)
  if (candidates.length === 1) return { kind: 'match', supplierName: candidates[0] }
  return candidates.length === 0 ? { kind: 'none' } : { kind: 'ambiguous', candidates }
}
