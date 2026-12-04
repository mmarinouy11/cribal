'use client'

import { CompanyWizard } from '@/components/register/company-wizard'

/** Public sign-up: the onboarding wizard with the account step. */
export default function RegisterPage() {
  return <CompanyWizard mode="register" />
}
