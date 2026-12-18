// PAG1.5: when Cribal re-reads a pending subscription from Mercado Pago
// without waiting for the webhook — on /plan and while the payer is back
// from the checkout (back_url). A checkout gets a minute before the first
// check, then at most one check every 30 s per subscription (per server
// process: the sync is idempotent, so another process checking too is harmless).

import { organizationBillingSubscriptions } from './queries'
import { syncSubscriptionFromMp, type ProcessorDeps, type SyncResult } from './processor'
import { defaultProcessorDeps } from './runtime'

export const SYNC_AFTER_MS = 60_000
export const SYNC_EVERY_MS = 30_000

const lastSync = new Map<string, number>()

/** Pure: a pending checkout older than a minute, not checked in the last 30 s. */
export function shouldSyncPending(
  sub: { status: string; providerSubscriptionId: string | null; createdAt: Date },
  now: Date,
  lastSyncAt: number | undefined
): boolean {
  if (sub.status !== 'pending' || !sub.providerSubscriptionId) return false
  if (now.getTime() - sub.createdAt.getTime() < SYNC_AFTER_MS) return false
  return lastSyncAt === undefined || now.getTime() - lastSyncAt >= SYNC_EVERY_MS
}

/**
 * Sync the organization's pending checkouts that are due. Never throws: a
 * Mercado Pago failure is logged and the page shows what is stored.
 */
export async function syncPendingForOrganization(
  organizationId: string,
  options: { now?: Date; deps?: ProcessorDeps; throttle?: Map<string, number> } = {}
): Promise<SyncResult[]> {
  const now = options.now ?? new Date()
  const throttle = options.throttle ?? lastSync
  const due = (await organizationBillingSubscriptions(organizationId)).filter((s) => shouldSyncPending(s, now, throttle.get(s.id)))
  if (due.length === 0) return []
  const deps = options.deps ?? defaultProcessorDeps()
  if (!deps.config.enabled) return []
  const results: SyncResult[] = []
  for (const sub of due) {
    throttle.set(sub.id, now.getTime())
    try {
      const result = await syncSubscriptionFromMp(deps, sub.id)
      if (result) results.push(result)
    } catch (error) {
      console.error(`[CRIBAL][BILLING] sync sub=${sub.id} falló: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  return results
}
