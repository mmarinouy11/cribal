// PAG1 → PAG2 hook: an approved charge needs an electronic invoice (e-factura).
// Until PAG2 issues them, the payment keeps invoiceStatus PENDING and is listed
// in /admin "Facturas pendientes" for the team to issue it by hand.

export interface ApprovedPayment {
  id: string
  companyId: string
  amount: number
  currency: string
}

export async function onPaymentApproved(payment: ApprovedPayment): Promise<void> {
  console.log(
    `[CRIBAL][BILLING] factura pendiente company=${payment.companyId} payment=${payment.id} amount=${payment.currency} ${payment.amount.toFixed(2)}`
  )
}

export const INVOICE_STATUSES = ['PENDING', 'ISSUED', 'NOT_REQUIRED'] as const
export type InvoiceStatus = (typeof INVOICE_STATUSES)[number]

/** An invoice reference as typed in /admin: trimmed, 1–80 characters. */
export function cleanInvoiceRef(value: string): string | null {
  const ref = value.trim().replace(/\s+/g, ' ')
  return ref.length > 0 && ref.length <= 80 ? ref : null
}

export interface PendingInvoiceRow {
  paymentId: string
  companyName: string
  legalName: string | null
  rut: string | null
  amount: number
  currency: string
  paidAt: Date | null
  /** PAG1.2: the USD price (VAT included) and the BCU rate of a peso charge. */
  amountUsd: number | null
  fxRate: number | null
  fxDate: Date | null
}

/** Missing data the e-factura needs (shown in red in /admin). */
export function missingInvoiceData(row: Pick<PendingInvoiceRow, 'legalName' | 'rut'>): { legalName: boolean; rut: boolean } {
  return { legalName: !row.legalName?.trim(), rut: !row.rut?.trim() }
}
