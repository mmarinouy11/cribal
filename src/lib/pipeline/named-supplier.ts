import type { TenderMatchText } from './match-text'

// CRIBA2.4: direct purchases (compra directa / por excepción) addressed to a
// supplier the buyer already chose — "SOPORTE Y MANTENIMIENTO SOFTWARE A EMPRESA
// FUSIONAR" (ARCE 1396430, OSE). Nobody else can win them, so they never reach
// the triage nor the AI.
//
// ARCE has no field for this: the detail page and the OCDS release of 1396430
// say "Compra Directa" (procurementMethod "open", no procurementMethodRationale),
// exactly like a common bread direct purchase (1395428, 1396064). The only
// difference is in the object text, which names the supplier. A missing pliego
// is not used: many common direct purchases have none either.
//
// Rule: the procedure is a direct purchase AND the object (title without the
// header, the detail object, the RSS description — never the items nor the
// buyer) says either
//   - "a / a la / al  empresa | firma | proveedor(a)  <name>", where <name> is
//     not a generic word ("a empresa especializada", "a la empresa que
//     resulte adjudicataria" do not count), or
//   - "proveedor / distribuidor / representante  exclusivo | único" or
//     "único proveedor".
// Pure.

/** Procedure types (normalizer.inferTenderType) this rule applies to. */
export const DIRECT_PURCHASE_TYPES: ReadonlySet<string> = new Set(['Compra Directa', 'Compra por Excepción'])

export const NAMED_SUPPLIER_REASON = 'direct_purchase_named_supplier'

const SUPPLIER_NOUNS: ReadonlySet<string> = new Set(['empresa', 'firma', 'proveedor', 'proveedora'])

// Words that, right after "a (la) empresa", describe a supplier instead of naming one.
const GENERIC_AFTER_SUPPLIER: ReadonlySet<string> = new Set([
  '#',
  'a', 'al', 'con', 'de', 'del', 'el', 'en', 'la', 'las', 'lo', 'los', 'o', 'para', 'por', 'que', 'un', 'una', 'y',
  'adjudicataria', 'adjudicatario', 'contratada', 'contratista', 'encargada', 'especializada', 'ganadora',
  'habilitada', 'idonea', 'interesada', 'interesadas', 'prestadora', 'privada', 'proveedora', 'responsable',
  'seleccionada', 'especializado', 'habilitado', 'idoneo', 'ramo',
])

const EXCLUSIVE_WORDS: ReadonlySet<string> = new Set(['exclusivo', 'exclusiva', 'unico', 'unica'])
const EXCLUSIVE_NOUNS: ReadonlySet<string> = new Set(['proveedor', 'proveedora', 'distribuidor', 'distribuidora', 'representante'])

/** The words that show the supplier is named, or null. */
export function namedSupplierPhrase(object: readonly string[]): string | null {
  for (let i = 0; i < object.length; i++) {
    const word = object[i]
    // "a empresa X", "a la firma X", "al proveedor X".
    if (word === 'a' || word === 'al') {
      let j = i + 1
      if (word === 'a' && object[j] === 'la') j++
      if (SUPPLIER_NOUNS.has(object[j] ?? '')) {
        const name = object[j + 1]
        if (name !== undefined && !GENERIC_AFTER_SUPPLIER.has(name)) return object.slice(i, j + 2).join(' ')
      }
    }
    // "proveedor exclusivo", "representante único".
    if (EXCLUSIVE_NOUNS.has(word) && EXCLUSIVE_WORDS.has(object[i + 1] ?? '')) return `${word} ${object[i + 1]}`
    // "único proveedor".
    if (EXCLUSIVE_WORDS.has(word) && EXCLUSIVE_NOUNS.has(object[i + 1] ?? '')) return `${word} ${object[i + 1]}`
  }
  return null
}

/** Why a direct purchase is addressed to a named supplier, or null when it is not one. */
export function directPurchaseNamedSupplier(tenderType: string, text: TenderMatchText): string | null {
  if (!DIRECT_PURCHASE_TYPES.has(tenderType)) return null
  return namedSupplierPhrase(text.object)
}
