// FK-safe deletion order for removing a company and everything that depends on
// it. Pure (no Prisma) so the ordering is unit-tested against the declared
// foreign keys; scripts/delete-company.ts executes the steps in this order.

export const COMPANY_DELETE_STEPS = [
  'chatMessages', // -> pliegoChats
  'pliegoChats', // -> opportunities
  'proposalChatMessages', // -> proposalChats
  'proposalChats', // -> opportunities
  'proposals', // -> opportunities
  'marketAnalyses', // -> opportunities
  'opportunities', // -> runs, companyConfig
  'rawPublications', // -> runs
  'runs', // -> companyConfig
  'failedTenders', // -> niches, companyConfig
  'niches', // -> companyConfig
  'companyProfile', // -> companyConfig
  'users', // -> companyConfig (memberships / reset tokens cascade from users)
  'companyConfig', // -> organization (member_companies / company_accesses cascade)
  'organization', // only when it has no companies left (memberships cascade)
] as const

export type CompanyDeleteStep = (typeof COMPANY_DELETE_STEPS)[number]

/** [child, parent]: the child's rows reference the parent and must go first. */
export const COMPANY_FK_DEPENDENCIES: readonly (readonly [CompanyDeleteStep, CompanyDeleteStep])[] = [
  ['chatMessages', 'pliegoChats'],
  ['pliegoChats', 'opportunities'],
  ['proposalChatMessages', 'proposalChats'],
  ['proposalChats', 'opportunities'],
  ['proposals', 'opportunities'],
  ['marketAnalyses', 'opportunities'],
  ['opportunities', 'runs'],
  ['opportunities', 'companyConfig'],
  ['rawPublications', 'runs'],
  ['runs', 'companyConfig'],
  ['failedTenders', 'niches'],
  ['failedTenders', 'companyConfig'],
  ['niches', 'companyConfig'],
  ['companyProfile', 'companyConfig'],
  ['users', 'companyConfig'],
  ['companyConfig', 'organization'],
]

/** Dependencies violated by `steps` (a child scheduled after its parent, or missing). */
export function orderingViolations(
  steps: readonly CompanyDeleteStep[],
  dependencies: readonly (readonly [CompanyDeleteStep, CompanyDeleteStep])[] = COMPANY_FK_DEPENDENCIES
): string[] {
  const position = new Map(steps.map((s, i) => [s, i]))
  const violations: string[] = []
  for (const [child, parent] of dependencies) {
    const c = position.get(child)
    const p = position.get(parent)
    if (c === undefined || p === undefined) violations.push(`${child} or ${parent} is missing`)
    else if (c > p) violations.push(`${child} must be deleted before ${parent}`)
  }
  return violations
}
