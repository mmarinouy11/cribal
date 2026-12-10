// "Convenio marco" (framework agreement): ARCE publishes the items without
// quantities — organisms buy later against the agreement — so a quote is unit
// prices only. Detected from the call's type or title. Pure.

const FRAMEWORK = /\bconvenio\s+marco\b/i

export function isFrameworkAgreement(opp: { title?: string | null; tenderType?: string | null }): boolean {
  return FRAMEWORK.test(opp.tenderType ?? '') || FRAMEWORK.test(opp.title ?? '')
}

export const FRAMEWORK_NOTICE =
  'Convenio marco: no hay cantidades fijas; los organismos compran después contra el convenio.'
