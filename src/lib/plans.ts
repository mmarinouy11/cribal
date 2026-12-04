import type { OrgKind } from '@prisma/client'

// Plan limits, in one place. Until billing (M5) the limits come from the
// organization kind; M5 switches this module to the organization's
// Subscription without changing its callers.
//   EMPRESA: 1 company (adding a second one means upgrading to SOCIO).
//   SOCIO:   5 companies (trial / included clients).
//   RED:     no limit.

/** Max companies per organization kind; null = unlimited. */
export const COMPANY_LIMITS: Readonly<Record<OrgKind, number | null>> = {
  EMPRESA: 1,
  SOCIO: 5,
  RED: null,
}

export function companyLimit(kind: OrgKind): number | null {
  return COMPANY_LIMITS[kind]
}

/** Whether an organization with `currentCount` companies may add one more. */
export function canAddCompany(org: { kind: OrgKind }, currentCount: number): boolean {
  const limit = companyLimit(org.kind)
  return limit === null || currentCount < limit
}

/** Plan label shown in "Mi organización". */
export const PLAN_LABELS: Readonly<Record<OrgKind, string>> = {
  EMPRESA: 'Empresa',
  SOCIO: 'Socio · prueba',
  RED: 'Socio Red',
}

/** Shown when a SOCIO organization reaches its trial limit. */
export const COMPANY_LIMIT_MESSAGE = 'Con la prueba podés tener hasta 5 clientes. Escribinos para sumar más.'
