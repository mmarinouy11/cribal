import type { Prisma } from '@prisma/client'

// Normalization of the onboarding wizard's company input, shared by the public
// registration (registerCompany) and by adding a company to an organization
// (createCompanyForOrganization), so both create identical CompanyConfig rows.

/** Fallback feed used only when the form supplies no RSS feeds at all. */
export const FALLBACK_RSS_FEED =
  'https://www.comprasestatales.gub.uy/consultas/rss/tipo-pub/ALL/familia/3'

export interface WizardCompanyInput {
  companyName: string
  description: string
  capabilities: string[]
  minimumScore: number
  /** How often the automatic criba runs (maps to lookbackDays). Defaults to daily. */
  lookbackDays?: number
  /** Only email when there is something relevant. Defaults to true. */
  emailOnlyWhenRelevant?: boolean
  relevantKeywords: string[]
  excludedKeywords: string[]
  excludedProducts: string[]
  rssFeeds: string[]
  /** Catalog articles chosen in onboarding (persisted; not yet used by the pipeline). */
  catalogArticleIds?: number[]
}

export type NewCompanyData = Omit<
  Prisma.CompanyConfigUncheckedCreateInput,
  'organizationId' | 'id' | 'notificationEmails'
>

const cleanList = (list: string[]): string[] => list.map((s) => s.trim()).filter(Boolean)

/** CompanyConfig fields for a new company (status PENDING, active, registered now). */
export function newCompanyData(input: WizardCompanyInput, now: Date = new Date()): NewCompanyData {
  const rssFeeds = cleanList(input.rssFeeds)
  return {
    companyName: input.companyName.trim(),
    description: input.description.trim() || null,
    capabilities: cleanList(input.capabilities),
    relevantKeywords: cleanList(input.relevantKeywords),
    excludedKeywords: cleanList(input.excludedKeywords),
    excludedProducts: cleanList(input.excludedProducts),
    minimumScore: Math.min(10, Math.max(5, Math.round(input.minimumScore) || 7)),
    // Cadence is limited to 1-7 days (default daily).
    lookbackDays: Math.min(7, Math.max(1, Math.round(input.lookbackDays ?? 1) || 1)),
    emailOnlyWhenRelevant: input.emailOnlyWhenRelevant ?? true,
    rssFeeds: rssFeeds.length > 0 ? rssFeeds : [FALLBACK_RSS_FEED],
    // Dedupe + keep only valid positive integer article ids.
    catalogArticleIds: Array.from(
      new Set((input.catalogArticleIds ?? []).filter((id) => Number.isInteger(id) && id > 0))
    ),
    isActive: true,
    registrationStatus: 'PENDING',
    registeredAt: now,
  }
}
