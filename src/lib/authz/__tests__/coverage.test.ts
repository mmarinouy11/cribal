// Run with: npm test (ts-node + Node's built-in test runner).
//
// Every server entry point must go through the authorization layer: each
// exported 'use server' function and each route handler calls getRequestContext
// (or getPageContext) AND a guard (requireCompanyAccess, getActiveCompanyScope,
// opportunityScope, …) — directly or through a local helper in the same file —
// or it is listed in ALLOW_LIST below with the reason it is safe.
// Adding a new action or route without a guard fails this test (and CI).

import assert from 'node:assert/strict'
import test from 'node:test'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { analyzeEntryPoints, destructuredExports, scanFunctions } from '../entrypoint-scan'

const ROOT = join(__dirname, '..', '..', '..', '..')
const SRC = join(ROOT, 'src')

type Kind = 'public' | 'platform-admin'

// Explicit, reviewed exceptions. Key: "<file>#<export>".
const ALLOW_LIST: Record<string, { kind: Kind; why: string }> = {
  // --- public: registration (no user or company exists yet) -----------------
  'src/lib/actions/auth.ts#registerCompany': { kind: 'public', why: 'self-service sign-up; rate limited per IP' },
  'src/lib/actions/register.ts#fetchAndClassifyValidationSample': { kind: 'public', why: 'onboarding sample from public ARCE feeds; no tenant data; rate limited' },
  'src/lib/actions/register.ts#reclassifyValidationItems': { kind: 'public', why: 'onboarding reclassification; no tenant data; rate limited' },
  'src/lib/actions/company-lookup.ts#lookupCompany': { kind: 'public', why: 'public company info lookup for the wizard; rate limited' },
  'src/lib/actions/onboarding-suggestions.ts#suggestAdjustmentsFromMarks': { kind: 'public', why: 'keyword suggestions from the wizard marks; rate limited' },
  'src/lib/actions/config.ts#generateCompanyConfig': { kind: 'public', why: 'AI config proposal from input text only; reads/writes no tenant data; rate limited without session' },
  // --- public: landing leads -------------------------------------------------
  'src/lib/actions/leads.ts#submitNewsletterLead': { kind: 'public', why: 'landing newsletter sign-up; honeypot + IP rate limit' },
  'src/lib/actions/leads.ts#submitContactLead': { kind: 'public', why: 'landing contact form; honeypot + IP rate limit' },
  // --- public: password reset ------------------------------------------------
  'src/lib/actions/password-reset.ts#requestPasswordReset': { kind: 'public', why: 'self-service reset request; generic answer, rate limited' },
  'src/lib/actions/password-reset.ts#isResetTokenValid': { kind: 'public', why: 'checks a hashed single-use token' },
  'src/lib/actions/password-reset.ts#resetPassword': { kind: 'public', why: 'consumes a hashed single-use token' },
  // --- public routes ---------------------------------------------------------
  'src/app/baja/route.ts#GET': { kind: 'public', why: 'one-click unsubscribe authorized by an HMAC-signed token' },
  'src/app/baja/route.ts#POST': { kind: 'public', why: 'RFC 8058 one-click unsubscribe, HMAC-signed token' },
  'src/app/api/catalog/search/route.ts#GET': { kind: 'public', why: 'global ARCE catalog search (no tenant data); IP rate limited' },
  'src/app/api/auth/[...nextauth]/route.ts#GET': { kind: 'public', why: 'NextAuth handlers' },
  'src/app/api/auth/[...nextauth]/route.ts#POST': { kind: 'public', why: 'NextAuth handlers' },
  'src/app/api/billing/mp/webhook/route.ts#POST': { kind: 'public', why: 'Mercado Pago webhook: HMAC-signed (MP_WEBHOOK_SECRET); re-reads every resource from the MP API' },
  // --- platform staff (must still check the DB-loaded platform role) --------
  'src/lib/actions/admin.ts#setCompanyRegistrationStatus': { kind: 'platform-admin', why: '/admin panel' },
  'src/lib/actions/admin.ts#setUserRole': { kind: 'platform-admin', why: '/admin panel' },
  'src/lib/actions/admin.ts#resetUserPassword': { kind: 'platform-admin', why: '/admin panel' },
  'src/lib/actions/admin.ts#triggerCompanyPipeline': { kind: 'platform-admin', why: '/admin panel' },
  'src/lib/actions/admin.ts#triggerAllPipelines': { kind: 'platform-admin', why: '/admin panel' },
  'src/lib/actions/admin.ts#manageSubscription': { kind: 'platform-admin', why: '/admin panel: manual subscription management (M5)' },
  'src/lib/actions/admin.ts#markInvoiceIssued': { kind: 'platform-admin', why: '/admin panel: pending e-facturas (PAG1)' },
  'src/app/api/admin/leads/route.ts#GET': { kind: 'platform-admin', why: 'leads CSV export for staff' },
  'src/lib/actions/company-selection.ts#enterAdminView': { kind: 'platform-admin', why: 'read-only "ver como" cookie; re-verified per request' },
  // --- no data access --------------------------------------------------------
  'src/lib/actions/company-selection.ts#exitAdminView': { kind: 'public', why: "only deletes the caller's own admin-view cookie" },
}

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) {
      if (name !== 'node_modules' && name !== '__tests__') walk(full, out)
    } else if (/\.(ts|tsx)$/.test(name)) {
      out.push(full)
    }
  }
  return out
}

interface EntryPoint {
  key: string
  hasContext: boolean
  hasGuard: boolean
  hasPlatformCheck: boolean
}

function discover(): { actions: EntryPoint[]; handlers: EntryPoint[] } {
  const actions: EntryPoint[] = []
  const handlers: EntryPoint[] = []
  for (const file of walk(SRC)) {
    const src = readFileSync(file, 'utf8')
    const rel = relative(ROOT, file).split('\\').join('/')
    const isAction = /^\s*['"]use server['"]/.test(src)
    const isRoute = /\/route\.ts$/.test(rel)
    if (!isAction && !isRoute) continue
    const verdicts = analyzeEntryPoints(src).filter(
      (v) => isAction || /^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)$/.test(v.name)
    )
    const bucket = isAction ? actions : handlers
    for (const v of verdicts) bucket.push({ key: `${rel}#${v.name}`, ...v })
    for (const name of destructuredExports(src)) {
      bucket.push({ key: `${rel}#${name}`, hasContext: false, hasGuard: false, hasPlatformCheck: false })
    }
  }
  return { actions, handlers }
}

const { actions, handlers } = discover()
const all = [...actions, ...handlers]

test('the scan finds every entry point (sanity: not silently empty)', () => {
  assert.ok(actions.length >= 33, `found only ${actions.length} server actions`)
  assert.ok(handlers.length >= 10, `found only ${handlers.length} route handlers`)
})

test('every server action and route handler is guarded or explicitly allow-listed', () => {
  const unguarded = all
    .filter((e) => !(e.hasContext && e.hasGuard) && !ALLOW_LIST[e.key])
    .map((e) => e.key)
  assert.deepEqual(unguarded, [], `unguarded entry points (add a guard or a reviewed ALLOW_LIST entry): ${unguarded.join(', ')}`)
})

test('platform-admin entries still check the DB-loaded platform role', () => {
  for (const [key, entry] of Object.entries(ALLOW_LIST)) {
    if (entry.kind !== 'platform-admin') continue
    const found = all.find((e) => e.key === key)
    assert.ok(found?.hasContext && found.hasPlatformCheck, `${key} must call getRequestContext + requirePlatformAdmin/isPlatformAdmin`)
  }
})

test('every guarded server action returns a typed result (runAction), never throws access errors', () => {
  const sources = new Map<string, string>()
  const checked = actions.filter(
    (e) => (e.hasContext && e.hasGuard) || ALLOW_LIST[e.key]?.kind === 'platform-admin'
  )
  assert.ok(checked.length >= 20, `only ${checked.length} actions checked`)
  const missing = checked
    .filter((e) => {
      const [file, name] = e.key.split('#')
      if (!sources.has(file)) sources.set(file, readFileSync(join(ROOT, file), 'utf8'))
      const fn = scanFunctions(sources.get(file) ?? '').find((f) => f.exported && f.name === name)
      return !fn || !/\brunAction\s*\(/.test(fn.body)
    })
    .map((e) => e.key)
  assert.deepEqual(missing, [])
})

test('M4 organization actions are guarded (never allow-listed)', () => {
  const orgActions = [
    'src/lib/actions/organization.ts#createCompanyForOrganization',
    'src/lib/actions/organization.ts#renameOrganization',
    'src/lib/actions/organization.ts#upgradeToSocio',
    'src/lib/actions/company-lookup.ts#lookupCompanyForOrganization',
    'src/lib/actions/config.ts#generateCompanyConfigForOrganization',
    'src/lib/actions/register.ts#fetchAndClassifyValidationSampleForOrganization',
    'src/lib/actions/register.ts#reclassifyValidationItemsForOrganization',
    'src/lib/actions/onboarding-suggestions.ts#suggestAdjustmentsFromMarksForOrganization',
  ]
  for (const key of orgActions) {
    const found = actions.find((e) => e.key === key)
    assert.ok(found, `${key} not found`)
    assert.ok(found.hasContext && found.hasGuard, `${key} must call getRequestContext + a guard`)
    assert.equal(ALLOW_LIST[key], undefined, `${key} must not be allow-listed`)
  }
})

test('the allow-list has no stale entries', () => {
  const keys = new Set(all.map((e) => e.key))
  const stale = Object.keys(ALLOW_LIST).filter((k) => !keys.has(k))
  assert.deepEqual(stale, [])
})

test('the scanner flags an unguarded action and follows local helpers', () => {
  const unguarded = `'use server'
export async function leak(id: string): Promise<{ ok: boolean }> {
  const text = \`{ not a brace } \${id}\` // { neither }
  return { ok: !!text }
}`
  const guarded = `'use server'
async function requireThing(id: string) {
  const ctx = await getRequestContext()
  return opportunityScope(ctx, id, 'MANAGE_COMPANY')
}
export async function act(id: string): Promise<void> {
  await requireThing(id)
}`
  const [leak] = analyzeEntryPoints(unguarded)
  assert.equal(leak.name, 'leak')
  assert.equal(leak.hasContext || leak.hasGuard, false)
  const [act] = analyzeEntryPoints(guarded)
  assert.equal(act.name, 'act')
  assert.equal(act.hasContext && act.hasGuard, true)
})
