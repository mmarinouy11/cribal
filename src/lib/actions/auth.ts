'use server'

import bcrypt from 'bcryptjs'
import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/db/prisma'
import { sendWelcomeEmail } from '@/lib/email/welcome'
import { saveOnboardingOpportunities } from '@/lib/actions/onboarding-opportunities'
import type { ClassifiedValidationItem } from '@/lib/register/validation'
import {
  chooseRegistrationOrganization,
  createCompanyAccount,
  DUPLICATE_EMAIL,
  type RegistrationPlan,
} from '@/lib/orgs/create-company-account'
import { RATE_LIMIT_MESSAGE, recordRegistration, registrationLimited } from '@/lib/public-limits'

// Fallback feed used only when the form supplies no RSS feeds at all.
const FALLBACK_RSS_FEED = 'https://www.comprasestatales.gub.uy/consultas/rss/tipo-pub/ALL/familia/3'

export interface RegisterCompanyInput {
  // Chosen plan (?plan=…). 'socio' creates a SOCIO organization named studioName.
  plan?: RegistrationPlan
  studioName?: string
  // Step 1
  companyName: string
  description: string
  // Step 2
  userName: string
  email: string
  password: string
  // Step 3
  capabilities: string[]
  minimumScore: number
  notificationEmail: string
  // How often the automatic criba runs (maps to lookbackDays). Defaults to daily.
  lookbackDays?: number
  // Only email when there is something relevant. New companies default to true.
  emailOnlyWhenRelevant?: boolean
  // Step 3 — AI-generated (or manually adjusted) configuration
  relevantKeywords: string[]
  excludedKeywords: string[]
  excludedProducts: string[]
  rssFeeds: string[]
  // Catalog articles chosen in onboarding (persisted; not yet used by the pipeline)
  catalogArticleIds?: number[]
  // Step 4 — validation sample the user reviewed (optional)
  validationItems?: ClassifiedValidationItem[]
}

export interface RegisterCompanyResult {
  success: boolean
  error?: string
}

export async function registerCompany(
  data: RegisterCompanyInput
): Promise<RegisterCompanyResult> {
  // At most a few completed registrations per IP per day.
  if (registrationLimited()) return { success: false, error: RATE_LIMIT_MESSAGE }

  // 1. Validate required fields.
  const companyName = data.companyName.trim()
  const userName = data.userName.trim()
  const email = data.email.trim().toLowerCase()
  const notificationEmail = (data.notificationEmail || email).trim().toLowerCase()

  if (!companyName) return { success: false, error: 'El nombre de la empresa es obligatorio' }
  const plan: RegistrationPlan = data.plan === 'socio' || data.plan === 'empresa' ? data.plan : null
  const orgChoice = chooseRegistrationOrganization(plan, data.studioName, companyName)
  if (!orgChoice.ok) return { success: false, error: orgChoice.error }
  if (!userName) return { success: false, error: 'Tu nombre es obligatorio' }
  if (!email) return { success: false, error: 'El email es obligatorio' }
  if (!data.password || data.password.length < 8) {
    return { success: false, error: 'La contraseña debe tener al menos 8 caracteres' }
  }

  // 2. Fast, friendly pre-check for an existing email. This is only UX — the
  // authoritative uniqueness guard lives inside the transaction below, so a race
  // between this check and the write can never leave an orphaned company.
  const existing = await prisma.user.findUnique({ where: { email } })
  if (existing) {
    return { success: false, error: 'Ya existe una cuenta con ese email' }
  }

  const minimumScore = Math.min(10, Math.max(5, Math.round(data.minimumScore) || 7))
  // Cadence maps to lookbackDays; clamp to the supported range (default daily).
  const lookbackDays = Math.min(7, Math.max(1, Math.round(data.lookbackDays ?? 1) || 1))
  // New companies default to "only when relevant" unless the form says otherwise.
  const emailOnlyWhenRelevant = data.emailOnlyWhenRelevant ?? true
  const capabilities = data.capabilities.map((c) => c.trim()).filter(Boolean)
  const passwordHash = await bcrypt.hash(data.password, 12)

  // Configuration comes from the form (AI-generated or manually adjusted).
  const cleanList = (list: string[]): string[] => list.map((s) => s.trim()).filter(Boolean)
  const rssFeeds = cleanList(data.rssFeeds)
  // Dedupe + keep only valid positive integer article ids.
  const catalogArticleIds = Array.from(
    new Set((data.catalogArticleIds ?? []).filter((id) => Number.isInteger(id) && id > 0))
  )

  // 3-5. Create organization, company, owner user, membership and profile
  // atomically. Any throw rolls back every row, so a company is never committed
  // without its organization and owning user.
  let newCompanyId = ''
  try {
    await prisma.$transaction(async (tx) => {
      const ids = await createCompanyAccount(tx, {
        email,
        userName,
        passwordHash,
        organization: orgChoice.organization,
        company: {
          companyName,
          description: data.description.trim() || null,
          capabilities,
          relevantKeywords: cleanList(data.relevantKeywords),
          excludedKeywords: cleanList(data.excludedKeywords),
          excludedProducts: cleanList(data.excludedProducts),
          minimumScore,
          lookbackDays,
          emailOnlyWhenRelevant,
          rssFeeds: rssFeeds.length > 0 ? rssFeeds : [FALLBACK_RSS_FEED],
          notificationEmails: [notificationEmail],
          catalogArticleIds,
          isActive: true,
          registrationStatus: 'PENDING',
          registeredAt: new Date(),
        },
      })
      newCompanyId = ids.companyId
    })
  } catch (error) {
    // A duplicate email (sentinel, or a P2002 unique violation from a race) gets
    // the friendly message; everything else is a generic failure.
    const isDuplicate =
      (error instanceof Error && error.message === DUPLICATE_EMAIL) ||
      (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')
    if (isDuplicate) {
      return { success: false, error: 'Ya existe una cuenta con ese email' }
    }
    const message = error instanceof Error ? error.message : String(error)
    console.error(`[CRIBAL][REGISTER] Error creando cuenta para ${email}: ${message}`)
    return { success: false, error: 'No se pudo crear la cuenta. Intentá nuevamente.' }
  }

  // Count only registrations that actually committed.
  recordRegistration()

  // 6. Persist the user's onboarding marks (relevant and not-relevant) as
  // source="onboarding" calibration data for the daily pipeline classifier.
  // They never show on the dashboard. Failure must not fail registration.
  try {
    const marks = data.validationItems ?? []
    if (marks.length > 0 && newCompanyId) {
      await saveOnboardingOpportunities(marks, newCompanyId)
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    console.error(`[CRIBAL][REGISTER] Error guardando oportunidades de onboarding: ${message}`)
  }

  // 7. Welcome email — failure here must not fail the registration.
  try {
    await sendWelcomeEmail({ to: email, userName, companyName })
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    console.error(`[CRIBAL][REGISTER] Error enviando email de bienvenida a ${email}: ${message}`)
  }

  console.log(`[CRIBAL][REGISTER] Cuenta creada: ${email} (${companyName})`)
  return { success: true }
}
