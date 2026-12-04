import type { OrgRole } from '@prisma/client'
import {
  hasCapability,
  type AccessPrincipal,
  type Capability,
  type CompanyRef,
  type MembershipFact,
} from './decide-access'
import { ForbiddenError } from './errors'

// Pure guards (no Prisma, no session). A CompanyScope is the ONLY way to build
// a tenant where-clause: it can only be minted here, after an access check (or
// by an explicitly named platform/system path), so a raw companyId from a
// session, a URL or a form can never reach a query unverified.

declare const companyScopeBrand: unique symbol

export interface CompanyScope {
  readonly companyId: string
  /** The capability this scope was verified for. */
  readonly capability: Capability
  /** True when minted by the read-only platform-admin view, not by membership. */
  readonly viaPlatformAdmin: boolean
  readonly [companyScopeBrand]: true
}

function mintScope(companyId: string, capability: Capability, viaPlatformAdmin: boolean): CompanyScope {
  return { companyId, capability, viaPlatformAdmin } as CompanyScope
}

/**
 * Check `capability` on an already-loaded company and mint its scope. Throws
 * ForbiddenError when the company is missing or the capability is not held.
 * (The async requireCompanyAccess in request-context.ts loads the company.)
 */
export function authorizeCompany(
  principal: AccessPrincipal,
  company: CompanyRef | null,
  capability: Capability
): CompanyScope {
  if (!company || !hasCapability(principal, company, capability)) throw new ForbiddenError()
  return mintScope(company.id, capability, false)
}

/**
 * Tenant filter for a query: `extra` plus the verified companyId. companyId is
 * applied last so `extra` can never override it.
 */
export function scopedWhere<T extends object = Record<never, never>>(
  scope: CompanyScope,
  extra?: T
): T & { companyId: string } {
  return { ...(extra ?? ({} as T)), companyId: scope.companyId }
}

/** The caller's membership in `organizationId` with one of `roles`, or Forbidden. */
export function requireOrgRole(
  principal: AccessPrincipal,
  organizationId: string,
  roles: readonly OrgRole[]
): MembershipFact {
  const membership = principal.memberships.find((m) => m.organizationId === organizationId)
  if (!membership || !roles.includes(membership.role)) throw new ForbiddenError()
  return membership
}

export function isPlatformAdmin(principal: AccessPrincipal): boolean {
  return principal.platformRole === 'ADMIN'
}

/**
 * Platform staff only (the /admin panel and its actions). Uses the role loaded
 * from the database, so a demoted user loses access immediately.
 */
export function requirePlatformAdmin(principal: AccessPrincipal): void {
  if (!isPlatformAdmin(principal)) throw new ForbiddenError('No autorizado')
}

/**
 * The single platform-staff bypass (replaces the copy-pasted admin branches):
 * a platform ADMIN may VIEW any company, read-only. Returns null for everyone
 * else or when no company is requested. Never grants MANAGE capabilities.
 */
export function platformAdminViewCompany(
  principal: AccessPrincipal,
  requestedCompanyId: string | null | undefined
): CompanyScope | null {
  if (!isPlatformAdmin(principal) || !requestedCompanyId) return null
  return mintScope(requestedCompanyId, 'READ', true)
}

/**
 * A trusted scope for system code that runs outside any user request (the
 * pipeline, scripts) on a company it already selected itself. Never call this
 * with an id that came from a request; `reason` documents the call site.
 */
export function systemCompanyScope(companyId: string, reason: string): CompanyScope {
  if (!companyId || !reason) throw new Error('systemCompanyScope requires a companyId and a reason')
  return mintScope(companyId, 'MANAGE_COMPANY', false)
}
