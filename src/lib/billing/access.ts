// PAG1: who may manage an organization's billing. Its OWNER/ADMIN, never in the
// platform admin's read-only "ver como" view. Unlike the other organization
// actions this works on a read-only plan: an expired account must be able to pay.

import type { OrgRole } from '@prisma/client'
import { ForbiddenError } from '@/lib/authz/errors'
import { requireOrgRole } from '@/lib/authz/guards'
import type { MembershipFact } from '@/lib/authz/decide-access'

export const BILLING_ROLES: readonly OrgRole[] = ['OWNER', 'ADMIN']

export function authorizeBillingManager(
  principal: Parameters<typeof requireOrgRole>[0],
  organizationId: string,
  adminView: boolean
): MembershipFact {
  if (adminView) throw new ForbiddenError()
  return requireOrgRole(principal, organizationId, BILLING_ROLES)
}

/**
 * The company a subscription is recorded under: the active one when it belongs
 * to the organization, else the organization's first company.
 */
export function billingCompanyId(activeCompanyId: string | null, organizationCompanyIds: readonly string[]): string | null {
  if (activeCompanyId && organizationCompanyIds.includes(activeCompanyId)) return activeCompanyId
  return organizationCompanyIds[0] ?? null
}
