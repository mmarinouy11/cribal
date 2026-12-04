import type { OrgKind, OrgRole } from '@prisma/client'
import type { AccessPrincipal } from '../authz/decide-access'
import { requireOrgRole } from '../authz/guards'
import { ActionError } from '../authz/action-result'
import { canAddCompany, COMPANY_LIMIT_MESSAGE } from '../plans'

// Pure organization rules (no Prisma, no session), unit-tested.

/** Roles that administer an organization (MANAGE_ORG). */
export const ORG_MANAGER_ROLES: readonly OrgRole[] = ['OWNER', 'ADMIN']

export interface OrgFacts {
  id: string
  kind: OrgKind
}

export const EMPRESA_LIMIT_MESSAGE =
  'Para gestionar más de una empresa pasás al plan Socio.'

/**
 * Adding a company to `org`: the caller must be OWNER/ADMIN of THAT
 * organization (ForbiddenError otherwise — MEMBER, VIEWER, other orgs) and the
 * plan must allow one more (ActionError INVALID with the limit message).
 */
export function authorizeAddCompany(
  principal: AccessPrincipal,
  org: OrgFacts,
  currentCount: number
): void {
  requireOrgRole(principal, org.id, ORG_MANAGER_ROLES)
  if (!canAddCompany(org, currentCount)) {
    throw new ActionError(
      'INVALID',
      org.kind === 'EMPRESA' ? EMPRESA_LIMIT_MESSAGE : COMPANY_LIMIT_MESSAGE
    )
  }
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
