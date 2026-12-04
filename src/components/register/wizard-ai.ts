import { lookupCompany, lookupCompanyForOrganization, type CompanyLookupResult } from '@/lib/actions/company-lookup'
import {
  generateCompanyConfig,
  generateCompanyConfigForOrganization,
  type GenerateConfigInput,
  type GeneratedCompanyConfig,
} from '@/lib/actions/config'
import {
  fetchAndClassifyValidationSample,
  fetchAndClassifyValidationSampleForOrganization,
  reclassifyValidationItems,
  reclassifyValidationItemsForOrganization,
  type ReclassifyResult,
  type ValidationSampleResult,
} from '@/lib/actions/register'
import {
  suggestAdjustmentsFromMarks,
  suggestAdjustmentsFromMarksForOrganization,
  type SuggestionCompanyInput,
} from '@/lib/actions/onboarding-suggestions'
import type { MarkedTenderInput, SuggestResult } from '@/lib/suggestions/types'
import type { CompanyProfileInput, UserExample, ValidationItem } from '@/lib/register/validation'
import type { ActionResult } from '@/lib/authz/action-result'

// The AI calls of the onboarding wizard, behind one interface so the same UI
// runs in two contexts: the public /register flow (session-free, rate limited
// per IP) and "Agregar cliente" inside the app (session + OWNER/ADMIN of the
// organization). An access failure in the app becomes the same error shape the
// wizard already renders.

export interface WizardAi {
  lookupCompany(companyName: string, country: string): Promise<CompanyLookupResult>
  generateConfig(input: GenerateConfigInput): Promise<GeneratedCompanyConfig>
  fetchSample(
    feeds: string[],
    relevantKeywords: string[],
    profile: CompanyProfileInput,
    extra: { exclusions?: string[]; userExamples?: UserExample[] }
  ): Promise<ValidationSampleResult>
  reclassify(
    items: ValidationItem[],
    profile: CompanyProfileInput,
    extra: { keywords: string[]; exclusions?: string[]; userExamples?: UserExample[] }
  ): Promise<ReclassifyResult>
  suggest(company: SuggestionCompanyInput, marked: MarkedTenderInput[]): Promise<SuggestResult>
}

export const PUBLIC_WIZARD_AI: WizardAi = {
  lookupCompany,
  generateConfig: generateCompanyConfig,
  fetchSample: fetchAndClassifyValidationSample,
  reclassify: reclassifyValidationItems,
  suggest: suggestAdjustmentsFromMarks,
}

function unwrap<T>(result: ActionResult<T>, onFailure: (message: string) => T): T {
  return result.ok ? result.data : onFailure(result.message)
}

export function organizationWizardAi(organizationId: string): WizardAi {
  return {
    lookupCompany: async (companyName, country) =>
      unwrap(await lookupCompanyForOrganization(organizationId, companyName, country), (message) => ({
        description: '',
        capabilities: '',
        found: false,
        status: 'error',
        message,
      })),
    generateConfig: async (input) =>
      unwrap(await generateCompanyConfigForOrganization(organizationId, input), (message) => ({
        relevantKeywords: [],
        excludedKeywords: [],
        excludedProducts: [],
        rssFeeds: [],
        minimumScore: 7,
        reasoning: '',
        error: message,
      })),
    fetchSample: async (feeds, keywords, profile, extra) =>
      unwrap(
        await fetchAndClassifyValidationSampleForOrganization(organizationId, feeds, keywords, profile, extra),
        (message) => ({
          status: 'arce_error',
          items: [],
          usedFallback: false,
          source: 'arce',
          fromCache: false,
          message,
        })
      ),
    reclassify: async (items, profile, extra) =>
      unwrap(await reclassifyValidationItemsForOrganization(organizationId, items, profile, extra), () => ({
        classifications: [],
        unclassifiedIds: items.map((i) => i.id),
      })),
    suggest: async (company, marked) =>
      unwrap(await suggestAdjustmentsFromMarksForOrganization(organizationId, company, marked), (message) => ({
        status: 'error',
        message,
      })),
  }
}
