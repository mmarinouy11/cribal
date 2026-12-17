// PAG1: what a billing state change tells people. Mails come in mails.ts; this
// is the single entry point the processor calls.

import type { BillingNotice, BillingSubRecord } from './transitions'

export async function notifyBilling(notice: BillingNotice, sub: BillingSubRecord): Promise<void> {
  console.log(`[CRIBAL][BILLING] aviso ${notice.kind} sub=${sub.id} org=${sub.organizationId}`)
}

/** A cancellation made from Cribal (the webhook then finds it already ended: no second notice). */
export async function notifyCancelled(billingSubscriptionId: string, accessUntil: Date | null): Promise<void> {
  console.log(`[CRIBAL][BILLING] aviso cancelled sub=${billingSubscriptionId} hasta=${accessUntil?.toISOString() ?? '—'}`)
}
