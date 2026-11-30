import { RegistrationStatus } from '@prisma/client'

// The dashboard welcome/onboarding banner should appear only while a company is
// genuinely onboarding: it has not become ACTIVE yet (no successful run), or its
// profile is missing an essential field the user can fill in /perfil.

export interface CompanyOnboardingInput {
  registrationStatus: RegistrationStatus
  capabilities: string[]
  relevantKeywords: string[]
}

export interface OnboardingBannerState {
  // "welcome": still onboarding (not ACTIVE yet). "incomplete": already ACTIVE but
  // the profile is missing essential fields.
  mode: 'welcome' | 'incomplete'
  // Spanish labels of the essential /perfil fields that are still empty.
  missingFields: string[]
}

/** Essential profile fields, with the Spanish label shown in the banner. */
const ESSENTIAL_FIELDS: { key: keyof Pick<CompanyOnboardingInput, 'capabilities' | 'relevantKeywords'>; label: string }[] = [
  { key: 'capabilities', label: 'capacidades' },
  { key: 'relevantKeywords', label: 'palabras clave' },
]

/** The essential /perfil fields that are still empty, as Spanish labels. */
export function missingProfileFields(company: CompanyOnboardingInput): string[] {
  return ESSENTIAL_FIELDS.filter((f) => company[f.key].length === 0).map((f) => f.label)
}

/**
 * The onboarding banner to show for a company, or null when it should not appear.
 * A company that is ACTIVE with a complete profile returns null (no banner).
 */
export function onboardingBannerState(company: CompanyOnboardingInput): OnboardingBannerState | null {
  const missingFields = missingProfileFields(company)
  if (company.registrationStatus !== RegistrationStatus.ACTIVE) {
    return { mode: 'welcome', missingFields }
  }
  if (missingFields.length > 0) {
    return { mode: 'incomplete', missingFields }
  }
  return null
}
