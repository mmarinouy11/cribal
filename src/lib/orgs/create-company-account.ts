import type { OrgKind, Prisma } from '@prisma/client'
import type { DbTransaction } from '../db/prisma'
import { REGISTER_COPY } from '../../content/landing/copy'
import { initialSubscription, planForKind } from '../subscriptions/rules'

// The body of the self-service registration transaction: organization +
// company + owner user + membership + empty profile. Takes the transaction
// client as a parameter so the caller owns the transaction (any throw rolls back
// every row) and so it can be unit-tested with a fake client.

/** Thrown inside the transaction when the email is already taken. */
export const DUPLICATE_EMAIL = 'DUPLICATE_EMAIL'

/** The organization a self-service registration creates. */
export interface RegistrationOrganization {
  kind: OrgKind
  name: string
}

export type RegistrationPlan = 'socio' | 'empresa' | null

export type OrganizationChoice =
  | { ok: true; organization: RegistrationOrganization }
  | { ok: false; error: string }

export const STUDIO_NAME_REQUIRED = REGISTER_COPY.studioNameRequired

/**
 * Which organization a registration creates. plan=socio: a SOCIO organization
 * named after the studio (required); the company registered in the wizard is
 * its first client. Anything else (plan=empresa or no plan): an EMPRESA
 * organization named after the company, as before.
 */
export function chooseRegistrationOrganization(
  plan: RegistrationPlan,
  studioName: string | undefined,
  companyName: string
): OrganizationChoice {
  if (plan === 'socio') {
    const name = (studioName ?? '').trim()
    if (!name) return { ok: false, error: STUDIO_NAME_REQUIRED }
    return { ok: true, organization: { kind: 'SOCIO', name } }
  }
  return { ok: true, organization: { kind: 'EMPRESA', name: companyName.trim() } }
}

export interface CompanyAccountInput {
  email: string
  userName: string
  passwordHash: string
  /** Defaults to an EMPRESA organization named after the company. */
  organization?: RegistrationOrganization
  /** Start of the trial (defaults to now). */
  now?: Date
  /** PERFIL2: razón social and RUT for the company's profile (already validated). */
  profile?: { legalName: string | null; rut: string | null }
  /** CompanyConfig fields; organizationId is set here, never by the caller. */
  company: Omit<Prisma.CompanyConfigUncheckedCreateInput, 'organizationId' | 'id'>
}

export interface CompanyAccountIds {
  organizationId: string
  companyId: string
  userId: string
}

export async function createCompanyAccount(
  tx: DbTransaction,
  input: CompanyAccountInput
): Promise<CompanyAccountIds> {
  // Enforce email uniqueness first, so a duplicate (or a race that slipped past
  // the caller's pre-check) aborts before anything is written.
  const clash = await tx.user.findUnique({ where: { email: input.email }, select: { id: true } })
  if (clash) throw new Error(DUPLICATE_EMAIL)

  // An EMPRESA organization for a company, or the SOCIO organization of a
  // studio (plan=socio) whose first client is this company.
  const orgData = input.organization ?? { name: input.company.companyName, kind: 'EMPRESA' as const }
  const organization = await tx.organization.create({ data: orgData, select: { id: true } })

  // Its trial, in the same transaction: EMPRESA 14 days, SOCIO 30 days.
  await tx.subscription.create({
    data: {
      organizationId: organization.id,
      ...initialSubscription(planForKind(orgData.kind), input.now ?? new Date()),
    },
  })

  const company = await tx.companyConfig.create({
    data: { ...input.company, organizationId: organization.id },
    select: { id: true },
  })

  // The user right after the company: the unique-email constraint is the most
  // likely failure, and failing here rolls the whole transaction back.
  // UserRole stays the platform role (USER); the org role lives on Membership.
  const user = await tx.user.create({
    data: {
      email: input.email,
      name: input.userName,
      passwordHash: input.passwordHash,
      companyId: company.id,
      role: 'USER',
    },
    select: { id: true },
  })

  await tx.membership.create({
    data: { userId: user.id, organizationId: organization.id, role: 'OWNER', scope: 'ALL' },
  })

  await tx.companyProfile.create({
    data: { companyId: company.id, legalName: input.profile?.legalName ?? null, rut: input.profile?.rut ?? null },
  })

  return { organizationId: organization.id, companyId: company.id, userId: user.id }
}
