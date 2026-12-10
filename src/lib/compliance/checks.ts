// Statuses of a requirement check (requirement_checks.status). Pure.

export const CHECK_STATUSES = ['PENDING', 'DONE', 'NA'] as const
export type CheckStatus = (typeof CHECK_STATUSES)[number]

export function isCheckStatus(value: unknown): value is CheckStatus {
  return typeof value === 'string' && (CHECK_STATUSES as readonly string[]).includes(value)
}
