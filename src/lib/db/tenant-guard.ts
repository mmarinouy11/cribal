// Defence in depth for tenant data: a Prisma query extension (see prisma.ts)
// runs every query through checkTenantQuery before it reaches the database.
// This module is pure (no Prisma client) so the classification is unit-tested.
//
// Two rules:
//  1. ALWAYS (even inside runUnscoped): a where clause must never contain
//     `companyId: undefined` or `companyId: null`. Prisma silently drops an
//     undefined filter, turning "this company's rows" into "every company's
//     rows" — the single worst leak path found in M0. companyId is required on
//     every tenant model, so null is never meaningful either.
//  2. Multi-row reads/writes on tenant models (findMany, findFirst, count,
//     aggregate, groupBy, updateMany, deleteMany) must carry a tenant filter —
//     companyId, an id, or for child models their parent key / parent relation —
//     unless explicitly running inside runUnscoped(reason, fn).
// Single-row operations addressed by a unique key (findUnique, update, delete,
// upsert, create) are not rule-2 checked: callers authorize the owning company
// first (authz/records.ts) — rule 1 still applies to their where clause.

/** Models carrying their own companyId column. */
export const DIRECT_TENANT_MODELS: ReadonlySet<string> = new Set([
  'CompanyProfile',
  'Opportunity',
  'Run',
  'FailedTender',
  'Niche',
  'MarketAnalysis',
  'Proposal',
  'PliegoChat',
  'ProposalChat',
  'QuoteLine',
  'RequirementCheck',
  // MKT3b: the SICE offers report a company uploads (private to it).
  'OfferReport',
  'OfferReportLine',
  // PAG1: a company's Mercado Pago subscriptions and their charges.
  'BillingSubscription',
  'BillingPayment',
])

/**
 * Company-independent models: public ARCE data and work derived from it once
 * for everyone (no companyId, never tenant-filtered). TenderConditions holds the
 * objective conditions of a call, shared by every company that has it.
 */
export const GLOBAL_MODELS: ReadonlySet<string> = new Set([
  'GlobalTender',
  'TenderConditions',
  'AiAnalysisCache',
  'GlobalIngestionRun',
  'FeedCache',
  'CatalogArticle',
  'CatalogScrapeSpec',
  'TenderOfferer',
  'TenderAwardLine',
  // PAG1: Mercado Pago notifications (idempotency/audit; resolved to a company only after the API is asked).
  'BillingWebhookEvent',
  // PAG1.2: BCU exchange rates.
  'FxRate',
])

/** Child models scoped through their parent: the parent key or relation filter. */
export const CHILD_TENANT_MODELS: Readonly<Record<string, { parentKey: string; relation: string }>> = {
  RawPublication: { parentKey: 'runId', relation: 'run' },
  ChatMessage: { parentKey: 'chatId', relation: 'chat' },
  ProposalChatMessage: { parentKey: 'chatId', relation: 'chat' },
}

/** Operations that read or write many rows and therefore need a tenant filter. */
export const SCOPE_REQUIRED_OPERATIONS: ReadonlySet<string> = new Set([
  'findMany',
  'findFirst',
  'findFirstOrThrow',
  'count',
  'aggregate',
  'groupBy',
  'updateMany',
  'updateManyAndReturn',
  'deleteMany',
])

export type GuardVerdict = { ok: true } | { ok: false; reason: string }

export interface TenantQuery {
  model: string | undefined
  operation: string
  args: unknown
  /** True inside runUnscoped (rule 2 is skipped; rule 1 still applies). */
  unscoped: boolean
}

type Obj = Record<string, unknown>

function isObj(value: unknown): value is Obj {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function whereOf(args: unknown): unknown {
  return isObj(args) ? args.where : undefined
}

/** An empty filter value: undefined/null, or an object whose every key is undefined. */
function isVanishingFilter(value: unknown): boolean {
  if (value === undefined || value === null) return true
  if (isObj(value)) {
    const keys = Object.keys(value)
    return keys.length > 0 && keys.every((k) => value[k] === undefined)
  }
  return false
}

/** Rule 1: find a companyId key with a vanishing value anywhere in the where tree. */
export function findVanishingCompanyId(where: unknown, path = 'where'): string | null {
  if (Array.isArray(where)) {
    for (let i = 0; i < where.length; i++) {
      const hit = findVanishingCompanyId(where[i], `${path}[${i}]`)
      if (hit) return hit
    }
    return null
  }
  if (!isObj(where)) return null
  for (const key of Object.keys(where)) {
    const value = where[key]
    if (key === 'companyId' && isVanishingFilter(value)) return `${path}.companyId`
    const hit = findVanishingCompanyId(value, `${path}.${key}`)
    if (hit) return hit
  }
  return null
}

/** A concrete key filter: a non-empty string, { equals: string } or a non-empty { in: [...] }. */
function isConcreteKeyFilter(value: unknown): boolean {
  if (typeof value === 'string') return value.length > 0
  if (!isObj(value)) return false
  if (typeof value.equals === 'string' && value.equals.length > 0) return true
  return Array.isArray(value.in) && value.in.length > 0 && value.in.every((v) => typeof v === 'string')
}

/** Rule 2: does this where clause pin the query to a tenant (or to specific rows)? */
export function hasTenantFilter(where: unknown, model: string): boolean {
  if (!isObj(where)) return false

  if (isConcreteKeyFilter(where.companyId) || isConcreteKeyFilter(where.id)) return true

  const child = CHILD_TENANT_MODELS[model]
  if (child) {
    if (isConcreteKeyFilter(where[child.parentKey])) return true
    const parent = where[child.relation]
    if (isObj(parent) && (isConcreteKeyFilter(parent.companyId) || isConcreteKeyFilter(parent.id))) {
      return true
    }
  }

  // AND: one tenant-filtered conjunct pins the whole query.
  const and = where.AND
  if (Array.isArray(and) && and.some((c) => hasTenantFilter(c, model))) return true
  if (isObj(and) && hasTenantFilter(and, model)) return true

  // OR: only when EVERY branch is tenant-filtered.
  const or = where.OR
  if (Array.isArray(or) && or.length > 0 && or.every((c) => hasTenantFilter(c, model))) return true

  return false
}

export function isTenantModel(model: string | undefined): boolean {
  return !!model && (DIRECT_TENANT_MODELS.has(model) || model in CHILD_TENANT_MODELS)
}

export function checkTenantQuery(q: TenantQuery): GuardVerdict {
  if (!isTenantModel(q.model)) return { ok: true }
  const model = q.model as string
  const where = whereOf(q.args)

  const vanishing = findVanishingCompanyId(where)
  if (vanishing) {
    return {
      ok: false,
      reason: `${model}.${q.operation}: ${vanishing} is undefined/null — the filter would vanish`,
    }
  }

  if (q.unscoped || !SCOPE_REQUIRED_OPERATIONS.has(q.operation)) return { ok: true }
  if (hasTenantFilter(where, model)) return { ok: true }
  return {
    ok: false,
    reason: `${model}.${q.operation} without a companyId / id / parent filter (wrap deliberate cross-tenant work in runUnscoped)`,
  }
}
