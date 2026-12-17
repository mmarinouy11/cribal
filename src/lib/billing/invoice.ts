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
