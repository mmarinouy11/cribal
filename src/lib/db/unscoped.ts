import { AsyncLocalStorage } from 'node:async_hooks'

// Explicit opt-out of the tenant guard's rule 2 (see tenant-guard.ts) for code
// that legitimately works across companies or outside a user request: the
// pipeline, platform-admin views, operator scripts. The reason is mandatory so
// every cross-tenant path is documented at its call site.
//
// Work started inside fn (including fire-and-forget promises) inherits the flag
// through AsyncLocalStorage. Rule 1 (no undefined/null companyId) still applies.

const unscoped = new AsyncLocalStorage<{ reason: string }>()

export function runUnscoped<T>(reason: string, fn: () => PromiseLike<T>): Promise<T> {
  if (!reason.trim()) throw new Error('runUnscoped requires a reason')
  // Await INSIDE the context: Prisma queries are lazy thenables that only run
  // when .then() is called, so returning one un-awaited would execute it after
  // the flag is gone.
  return unscoped.run({ reason }, async () => await fn())
}

/** The reason of the enclosing runUnscoped, or undefined when scoped. */
export function currentUnscopedReason(): string | undefined {
  return unscoped.getStore()?.reason
}
