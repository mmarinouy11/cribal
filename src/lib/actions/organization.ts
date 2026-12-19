'use server'

import { cookies } from 'next/headers'
import { revalidatePath } from 'next/cache'
import { prisma } from '@/lib/db/prisma'
import { getRequestContext, requireOrgManager } from '@/lib/authz/request-context'
import { ActionError, NotFoundError, runAction, type ActionResult } from '@/lib/authz/action-result'
import {
  ACTIVE_COMPANY_COOKIE,
  ACTIVE_COMPANY_COOKIE_OPTIONS,
  ADMIN_VIEW_COOKIE,
} from '@/lib/authz/selection-cookies'
import { authorizeAddCompany, authorizeUpgradeToSocio } from '@/lib/orgs/org-rules'
import { planStateFor } from '@/lib/plans'
import { initialSubscription, upgradePatch } from '@/lib/subscriptions/rules'
import { STUDIO_NAME_REQUIRED } from '@/lib/orgs/create-company-account'
import { newCompanyData, newCompanyFiscalIds, type WizardCompanyInput } from '@/lib/orgs/company-input'
import { saveOnboardingOpportunities } from '@/lib/actions/onboarding-opportunities'
import type { ClassifiedValidationItem } from '@/lib/register/validation'
import { defaultBillingDeps, syncSocioAmount } from '@/lib/billing/service'

// "Mi organización" actions. Every one goes through getRequestContext and
// requireOrgManager (OWNER/ADMIN of that organization, never in the admin view).

const ORG_NOT_FOUND = 'No encontramos esa organización.'

/**
 * Add a company (client) to an organization from the logged-in wizard.
 * Requires OWNER/ADMIN on that organization and room in the plan
 * (lib/plans.ts). Creates the CompanyConfig (PENDING, notifications to the
 * current user) and its profile in one transaction, saves the onboarding marks,
 * and makes it the active company.
 */
export async function createCompanyForOrganization(
  organizationId: string,
  input: WizardCompanyInput,
  validationItems: ClassifiedValidationItem[] = []
): Promise<ActionResult<{ companyId: string; companyName: string }>> {
  return runAction(async () => {
    const ctx = await getRequestContext()
    await requireOrgManager(ctx, organizationId)
    const companyName = input.companyName.trim()
    if (!companyName) throw new ActionError('INVALID', 'El nombre de la empresa es obligatorio')
    const fiscal = newCompanyFiscalIds(input)
    if (!fiscal.ok) throw new ActionError('INVALID', fiscal.error)

    const user = await prisma.user.findUnique({ where: { id: ctx.userId }, select: { email: true } })
    if (!user) throw new NotFoundError()
    const data = newCompanyData({ ...input, companyName })

    const company = await prisma.$transaction(async (tx) => {
      // Re-check the limit inside the transaction, right before inserting.
      const org = await tx.organization.findUnique({
        where: { id: organizationId },
        select: {
          id: true,
          kind: true,
          subscription: { select: { plan: true, status: true, trialEndsAt: true } },
          _count: { select: { companies: true } },
        },
      })
      if (!org) throw new NotFoundError(ORG_NOT_FOUND)
      authorizeAddCompany(ctx, org, planStateFor(org.subscription, org.kind), org._count.companies, new Date())
      const created = await tx.companyConfig.create({
        data: { ...data, organizationId: org.id, notificationEmails: [user.email] },
        select: { id: true, companyName: true },
      })
      await tx.companyProfile.create({ data: { companyId: created.id, legalName: fiscal.legalName, rut: fiscal.rut } })
      return created
    })

    // Onboarding marks: calibration data for the classifier (never on the
    // dashboard). A failure here must not undo the company.
    try {
      if (validationItems.length > 0) await saveOnboardingOpportunities(validationItems, company.id)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      console.error(`[CRIBAL][ORG] Error guardando oportunidades de onboarding: ${message}`)
    }

    const jar = cookies()
    jar.set(ACTIVE_COMPANY_COOKIE, company.id, ACTIVE_COMPANY_COOKIE_OPTIONS)
    jar.delete(ADMIN_VIEW_COOKIE)
    revalidatePath('/', 'layout')
    console.log(`[CRIBAL][ORG] empresa agregada org=${organizationId} company=${company.id}`)
    // PAG1: a Socio card subscription charges the new client count from the next charge.
    await syncSocioAmount(defaultBillingDeps(), organizationId)
    return { companyId: company.id, companyName: company.companyName }
  })
}


const MAX_ORG_NAME = 120

/** Rename the organization (OWNER/ADMIN). */
export async function renameOrganization(organizationId: string, name: string): Promise<ActionResult<{ name: string }>> {
  return runAction(async () => {
    await requireOrgManager(await getRequestContext(), organizationId)
    const clean = name.trim().slice(0, MAX_ORG_NAME)
    if (!clean) throw new ActionError('INVALID', 'El nombre no puede quedar vacío.')
    const updated = await prisma.organization.update({
      where: { id: organizationId },
      data: { name: clean },
      select: { name: true },
    })
    revalidatePath('/organizacion')
    revalidatePath('/', 'layout')
    return updated
  })
}

/**
 * EMPRESA → SOCIO: the organization's OWNER confirms the upgrade (studio name)
 * before adding a second company. Only OWNER, only from EMPRESA.
 */
export async function upgradeToSocio(organizationId: string, studioName: string): Promise<ActionResult> {
  return runAction(async () => {
    const ctx = await getRequestContext()
    await requireOrgManager(ctx, organizationId, ['OWNER'])
    const org = await prisma.organization.findUnique({
      where: { id: organizationId },
      select: { id: true, kind: true, subscription: { select: { status: true, trialEndsAt: true, notes: true } } },
    })
    if (!org) throw new NotFoundError('No encontramos esa organización.')
    authorizeUpgradeToSocio(ctx, org)
    const name = studioName.trim().slice(0, MAX_ORG_NAME)
    if (!name) throw new ActionError('INVALID', STUDIO_NAME_REQUIRED)
    const now = new Date()
    // Organization and subscription change together: plan SOCIO, trial of at
    // least 30 days from now (or a billing note when already ACTIVE).
    await prisma.$transaction(async (tx) => {
      await tx.organization.update({ where: { id: org.id }, data: { kind: 'SOCIO', name } })
      if (org.subscription) {
        await tx.subscription.update({ where: { organizationId: org.id }, data: upgradePatch(org.subscription, now) })
      } else {
        await tx.subscription.create({ data: { organizationId: org.id, ...initialSubscription('SOCIO', now) } })
      }
    })
    console.log(`[CRIBAL][ORG] upgrade org=${org.id} EMPRESA→SOCIO user=${ctx.userId}`)
    revalidatePath('/organizacion')
    revalidatePath('/', 'layout')
  })
}
