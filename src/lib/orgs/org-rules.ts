import type { OrgKind, OrgRole } from '@prisma/client'
import type { AccessPrincipal } from '../authz/decide-access'
import { requireOrgRole } from '../authz/guards'
import { ActionError } from '../authz/action-result'
import { addCompanyDecision, type PlanState } from '../plans'

// Pure organization rules (no Prisma, no session), unit-tested.

/** Roles that administer an organization (MANAGE_ORG). */
export const ORG_MANAGER_ROLES: readonly OrgRole[] = ['OWNER', 'ADMIN']

export interface OrgFacts {
  id: string
  kind: OrgKind
}

/**
 * Adding a company to `org`: the caller must be OWNER/ADMIN of THAT
 * organization (ForbiddenError otherwise — MEMBER, VIEWER, other orgs) and the
 * subscription must allow one more (ActionError INVALID with the plan message;
 * read-only subscriptions allow none). Returns the notice to show, if any
 * (e.g. the price of an extra Socio client).
 */
export function authorizeAddCompany(
  principal: AccessPrincipal,
  org: OrgFacts,
  plan: PlanState,
  currentCount: number,
  now: Date
): string | null {
  requireOrgRole(principal, org.id, ORG_MANAGER_ROLES)
  const decision = addCompanyDecision(plan, currentCount, now)
  if (!decision.allowed) throw new ActionError('INVALID', decision.message)
  return decision.notice
}

/**
 * Upgrading an organization to SOCIO: only its OWNER, and only from EMPRESA
 * (a SOCIO or RED organization never changes kind here).
 */
export function authorizeUpgradeToSocio(principal: AccessPrincipal, org: OrgFacts): void {
  requireOrgRole(principal, org.id, ['OWNER'])
  if (org.kind !== 'EMPRESA') {
    throw new ActionError('INVALID', 'Tu organización ya puede gestionar varias empresas.')
  }
}
