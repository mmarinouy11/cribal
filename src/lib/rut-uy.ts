// PERFIL2: Uruguayan RUT and razón social validation, shared by the client
// forms and the server actions (same messages both sides). Pure, client-safe.
//
// RUT: 12 digits; the last is the DGI check digit — módulo 11 with weights
// 4,3,2,9,8,7,6,5,4,3,2 over the first 11 digits: remainder 0 → 0, remainder 1
// → no valid RUT, otherwise 11 − remainder. Checked against real RUTs published
// by ARCE (e.g. 216526000014, 210908930011, 215506910017).

export const RUT_LENGTH = 12
const WEIGHTS = [4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] as const

export const RUT_ERRORS = {
  required: 'Ingresá el RUT',
  length: 'El RUT tiene que tener 12 dígitos',
  checkDigit: 'El dígito verificador no coincide',
} as const

export interface RutValidation {
  ok: boolean
  /** Digits only (spaces, dots and dashes removed), even when invalid. */
  normalized: string
  error: string | null
}

/** "21.652.600-0014" → "216526000014": spaces, dots and dashes out. */
export function normalizeRutInput(value: string): string {
  return value.replace(/[\s.\-–]/g, '')
}

/** The DGI check digit for the first 11 digits, or null when none exists (remainder 1). */
export function rutCheckDigit(first11: string): number | null {
  const sum = WEIGHTS.reduce((acc, w, i) => acc + w * Number(first11[i]), 0)
  const remainder = sum % 11
  if (remainder === 0) return 0
  if (remainder === 1) return null
  return 11 - remainder
}

export function validateRut(value: string): RutValidation {
  const normalized = normalizeRutInput(value)
  if (!normalized) return { ok: false, normalized, error: RUT_ERRORS.required }
  if (!/^\d{12}$/.test(normalized)) return { ok: false, normalized, error: RUT_ERRORS.length }
  const expected = rutCheckDigit(normalized.slice(0, 11))
  if (expected === null || expected !== Number(normalized[11])) return { ok: false, normalized, error: RUT_ERRORS.checkDigit }
  return { ok: true, normalized, error: null }
}

export const LEGAL_NAME_ERRORS = {
  required: 'Ingresá la razón social',
  tooShort: 'La razón social tiene que tener al menos 3 caracteres',
  onlyNumbers: 'La razón social no puede ser solo números',
} as const

/** Razón social: at least 3 characters and not only numbers. Required when there is a RUT. */
export function validateLegalName(value: string, required: boolean): string | null {
  const name = value.trim()
  if (!name) return required ? LEGAL_NAME_ERRORS.required : null
  if (name.length < 3) return LEGAL_NAME_ERRORS.tooShort
  if (/^[\d\s.\-–/]+$/.test(name)) return LEGAL_NAME_ERRORS.onlyNumbers
  return null
}

export const MOVE_TO_RUT_SUGGESTION = 'Parece que cargaste el RUT en la razón social'
export const MOVE_TO_RUT_ACTION = 'Moverlo al RUT'

/** The razón social holds a valid RUT and the RUT is empty: offer to move it. */
export function suggestMoveToRut(legalName: string, rut: string): boolean {
  return !normalizeRutInput(rut) && validateRut(legalName).ok
}

export interface FiscalIdsInput {
  legalName: string
  rut: string
}

export interface FiscalIdsValidation {
  ok: boolean
  legalNameError: string | null
  rutError: string | null
  /** RUT digits only, or null when empty. */
  rut: string | null
  legalName: string | null
}

/**
 * Both fields together. `required`: new companies must have both; existing
 * ones may leave both empty (they only see the notice), but whatever they fill
 * must be valid, and a RUT needs its razón social.
 */
export function validateFiscalIds(input: FiscalIdsInput, required: boolean): FiscalIdsValidation {
  const legalName = input.legalName.trim()
  const hasRut = normalizeRutInput(input.rut) !== ''
  const rut = hasRut || required ? validateRut(input.rut) : null
  const rutError = rut && !rut.ok ? rut.error : null
  const legalNameError = validateLegalName(legalName, required || hasRut)
  return {
    ok: rutError === null && legalNameError === null,
    legalNameError,
    rutError,
    rut: rut?.ok ? rut.normalized : null,
    legalName: legalName || null,
  }
}

export type FiscalIdsProblem = 'falta RUT' | 'falta razón social' | 'RUT inválido' | 'razón social inválida'

/** What is missing or wrong in a stored pair (banner, /admin, companies:missing-ids). Empty = complete. */
export function fiscalIdsProblems(legalName: string | null | undefined, rut: string | null | undefined): { problem: FiscalIdsProblem; detail: string | null }[] {
  const out: { problem: FiscalIdsProblem; detail: string | null }[] = []
  const r = (rut ?? '').trim()
  const n = (legalName ?? '').trim()
  if (!r) out.push({ problem: 'falta RUT', detail: null })
  else {
    const v = validateRut(r)
    if (!v.ok) out.push({ problem: 'RUT inválido', detail: v.error })
  }
  if (!n) out.push({ problem: 'falta razón social', detail: null })
  else {
    const e = validateLegalName(n, true)
    if (e) out.push({ problem: 'razón social inválida', detail: e })
  }
  return out
}
