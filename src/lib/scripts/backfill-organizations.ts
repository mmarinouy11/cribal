import 'dotenv/config'
import { prisma } from '../db/prisma'
import {
  planOrganizationBackfill,
  projectVerification,
  verifyOrganizationBackfill,
  type BackfillCompany,
  type BackfillMembership,
  type BackfillUser,
  type BackfillVerification,
} from '../orgs/backfill-plan'

/**
 * M1 backfill: give every CompanyConfig without an organization its own EMPRESA
 * organization and make each of its users an OWNER (scope ALL). Idempotent —
 * re-running creates nothing new. DRY-RUN by default; set APPLY=1 to write.
 *
 *   npm run backfill:organizations            # dry run: prints the plan only
 *   APPLY=1 npm run backfill:organizations    # applies, then verifies
 *
 * Exits non-zero when, after APPLY, any company lacks an organization or any
 * user lacks the membership matching their company's organization.
 */

const TAG = '[CRIBAL][BACKFILL-ORGS]'
const APPLY = process.env.APPLY === '1'

interface State {
  companies: BackfillCompany[]
  users: BackfillUser[]
  memberships: BackfillMembership[]
  organizationCount: number
}

async function loadState(): Promise<State> {
  const [companies, users, memberships, organizationCount] = await Promise.all([
    prisma.companyConfig.findMany({
      select: { id: true, companyName: true, organizationId: true },
      orderBy: { createdAt: 'asc' },
    }),
    prisma.user.findMany({ select: { id: true, email: true, companyId: true } }),
    prisma.membership.findMany({ select: { userId: true, organizationId: true } }),
    prisma.organization.count(),
  ])
  return { companies, users, memberships, organizationCount }
}

function printVerification(label: string, v: BackfillVerification): void {
  console.log(`${TAG} ${label}`)
  console.log(
    `  companies: total=${v.companiesTotal} con_org=${v.companiesWithOrg} sin_org=${v.companiesWithoutOrg}`
  )
  console.log(
    `  users:     con_companyId=${v.usersWithCompany} con_membership=${v.usersWithMatchingMembership} faltantes=${v.usersMissingMembership}`
  )
  console.log(`  organizations=${v.organizations} memberships=${v.memberships}`)
  console.log(`  estado=${v.ok ? 'OK' : 'INCOMPLETO'}`)
}

/** Create one EMPRESA org per company still without one (each in its own transaction). */
async function createOrganizations(state: State): Promise<number> {
  let created = 0
  for (const company of state.companies.filter((c) => c.organizationId === null)) {
    try {
      await prisma.$transaction(async (tx) => {
        const org = await tx.organization.create({
          data: { name: company.companyName, kind: 'EMPRESA' },
        })
        // Guarded link: only if the company still has no organization, so a
        // concurrent run cannot attach two organizations to one company.
        const linked = await tx.companyConfig.updateMany({
          where: { id: company.id, organizationId: null },
          data: { organizationId: org.id },
        })
        if (linked.count === 0) throw new Error('ALREADY_LINKED')
      })
      created++
      console.log(`${TAG} org creada para "${company.companyName}" (${company.id})`)
    } catch (error) {
      if (error instanceof Error && error.message === 'ALREADY_LINKED') {
        console.log(`${TAG} "${company.companyName}" ya tenía organización — se omite`)
        continue
      }
      throw error
    }
  }
  return created
}

/** Create the missing OWNER memberships (every company now has an organization). */
async function createMemberships(state: State): Promise<number> {
  const plan = planOrganizationBackfill(state.companies, state.users, state.memberships)
  const data = plan.memberships
    .filter((m): m is typeof m & { organizationId: string } => m.organizationId !== null)
    .map((m) => ({
      userId: m.userId,
      organizationId: m.organizationId,
      role: 'OWNER' as const,
      scope: 'ALL' as const,
    }))
  if (data.length === 0) return 0
  const result = await prisma.membership.createMany({ data, skipDuplicates: true })
  for (const m of plan.memberships) {
    console.log(`${TAG} membership OWNER: ${m.email} → empresa ${m.companyId}`)
  }
  return result.count
}

async function main(): Promise<void> {
  console.log(`${TAG} modo=${APPLY ? 'APPLY' : 'DRY-RUN (sin cambios; usar APPLY=1 para aplicar)'}`)

  const before = await loadState()
  const plan = planOrganizationBackfill(before.companies, before.users, before.memberships)
  printVerification('estado actual', verifyOrganizationBackfill(
    before.companies,
    before.users,
    before.memberships,
    before.organizationCount
  ))
  console.log(
    `${TAG} plan: organizations_a_crear=${plan.organizations.length} memberships_a_crear=${plan.memberships.length}`
  )
  for (const org of plan.organizations) console.log(`  + org EMPRESA "${org.name}" (empresa ${org.companyId})`)
  for (const m of plan.memberships) console.log(`  + OWNER ${m.email} (empresa ${m.companyId})`)

  if (!APPLY) {
    printVerification(
      'estado proyectado tras APPLY',
      projectVerification(before.companies, before.users, before.memberships, before.organizationCount, plan)
    )
    return
  }

  const orgsCreated = await createOrganizations(before)
  const membershipsCreated = await createMemberships(await loadState())
  console.log(`${TAG} creadas: organizations=${orgsCreated} memberships=${membershipsCreated}`)

  const after = await loadState()
  const verification = verifyOrganizationBackfill(
    after.companies,
    after.users,
    after.memberships,
    after.organizationCount
  )
  printVerification('estado final', verification)
  if (!verification.ok) process.exitCode = 1
}

main()
  .catch((error) => {
    const message = error instanceof Error ? error.message : String(error)
    console.error(`${TAG} Error: ${message}`)
    process.exitCode = 1
  })
  .finally(() => prisma.$disconnect())
