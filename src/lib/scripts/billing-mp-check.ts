import 'dotenv/config'
import { mpClient, MpApiError, checkoutUrl } from '../billing/mp-client'

/**
 * PAG1 Part 0: does Mercado Pago Uruguay accept a subscription without a plan
 * (preapproval, status "pending") in USD? Creates one monthly and one
 * annual preapproval with the SANDBOX credentials and prints what MP answers
 * (id, status, init_point, or the whole error). Writes nothing to the database.
 *
 * Usage: MP_ACCESS_TOKEN=TEST-… MP_TEST_PAYER_EMAIL=test_user_…@testuser.com npm run billing:mp-check
 *        (optional: BILLING_CHECK_CURRENCY=UYU to try pesos)
 */
async function main(): Promise<void> {
  const payer = process.env.MP_TEST_PAYER_EMAIL?.trim()
  if (!process.env.MP_ACCESS_TOKEN) throw new Error('Falta MP_ACCESS_TOKEN (credencial de sandbox)')
  if (!payer) throw new Error('Falta MP_TEST_PAYER_EMAIL (usuario de prueba comprador)')
  const currency = (process.env.BILLING_CHECK_CURRENCY ?? 'USD').trim().toUpperCase()
  const client = mpClient()

  for (const frequency of [1, 12]) {
    console.log(`\n[MP-CHECK] preapproval sin plan · ${currency} 35.38 · cada ${frequency} mes(es)`)
    try {
      const preapproval = await client.createPreapproval({
        reason: `Cribal · verificación ${frequency === 1 ? 'mensual' : 'anual'}`,
        payer_email: payer,
        back_url: 'https://cribal.uy/plan',
        external_reference: `mp-check:${frequency}:${Date.now()}`,
        auto_recurring: { frequency, frequency_type: 'months', transaction_amount: 35.38, currency_id: currency },
        status: 'pending',
      })
      console.log(`[MP-CHECK] OK id=${preapproval.id} status=${preapproval.status}`)
      console.log(`[MP-CHECK] init_point=${checkoutUrl(preapproval, 'sandbox') ?? '(sin init_point)'}`)
      console.log(JSON.stringify(preapproval, null, 2))
    } catch (error) {
      if (error instanceof MpApiError) {
        console.log(`[MP-CHECK] RECHAZADO HTTP ${error.status}`)
        console.log(JSON.stringify(error.body, null, 2))
      } else {
        const cause = error instanceof Error && error.cause instanceof Error ? ` (${error.cause.message})` : ''
        console.log(`[MP-CHECK] ERROR ${error instanceof Error ? error.message : String(error)}${cause}`)
      }
    }
  }
}

main().catch((error: unknown) => {
  console.error(error)
  process.exitCode = 1
})
