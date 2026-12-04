import type { Prisma } from '@prisma/client'
import type { DbTransaction } from '../db/prisma'

// The body of the self-service registration transaction: organization +
// company + owner user + membership + empty profile. Takes the transaction
// client as a parameter so the caller owns the transaction (any throw rolls back
// every row) and so it can be unit-tested with a fake client.

/** Thrown inside the transaction when the email is already taken. */
export const DUPLICATE_EMAIL = 'DUPLICATE_EMAIL'

export interface CompanyAccountInput {
  email: string
  userName: string
  passwordHash: string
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

  // Every new account is its own EMPRESA organization; it becomes SOCIO later,
  // when it adds a second company (not in M1).
  const organization = await tx.organization.create({
    data: { name: input.company.companyName, kind: 'EMPRESA' },
    select: { id: true },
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

  await tx.companyProfile.create({ data: { companyId: company.id } })

  return { organizationId: organization.id, companyId: company.id, userId: user.id }
}
