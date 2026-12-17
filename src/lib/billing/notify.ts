// PAG1: what a billing state change tells people. Mails come in mails.ts; this
// is the single entry point the processor calls.

import type { BillingNotice, BillingSubRecord } from './transitions'

export async function notifyBilling(notice: BillingNotice, sub: BillingSubRecord): Promise<void> {
  console.log(`[CRIBAL][BILLING] aviso ${notice.kind} sub=${sub.id} org=${sub.organizationId}`)
}
