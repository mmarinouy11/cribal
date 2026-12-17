import 'dotenv/config'
import { mpClient, MpApiError, type MpPreapproval } from '../billing/mp-client'

/**
 * PAG1.2 Part 3: does Mercado Pago restrict changing a preapproval's amount?
 * With the SANDBOX credentials: creates a pending UYU preapproval (or uses
 * MP_CHECK_PREAPPROVAL_ID, e.g. one authorized by a test buyer, to test an
 * authorized one close to its charge), then PUTs auto_recurring.transaction_amount
 * with +2%, +30% and ×3, printing each answer in full, and cancels the one it
 * created. Writes nothing to the database.
 *
 * Usage: MP_ACCESS_TOKEN=TEST-… MP_TEST_PAYER_EMAIL=test_user_…@testuser.com npm run billing:mp-amount-check
 */
function report(label: string, error: unknown): void {
  if (error instanceof MpApiError) {
    console.log(`[MP-AMOUNT] ${label}: RECHAZADO HTTP ${error.status}`)
    console.log(JSON.stringify(error.body, null, 2))
  } else {
    console.log(`[MP-AMOUNT] ${label}: ERROR ${error instanceof Error ? error.message : String(error)}`)
  }
}

async function main(): Promise<void> {
  if (!process.env.MP_ACCESS_TOKEN) throw new Error('Falta MP_ACCESS_TOKEN (credencial de sandbox)')
  const client = mpClient()
  const existing = process.env.MP_CHECK_PREAPPROVAL_ID?.trim()
  let preapproval: MpPreapproval
  if (existing) {
    preapproval = await client.getPreapproval(existing)
  } else {
    const payer = process.env.MP_TEST_PAYER_EMAIL?.trim()
    if (!payer) throw new Error('Falta MP_TEST_PAYER_EMAIL (usuario de prueba comprador)')
    preapproval = await client.createPreapproval({
      reason: 'Cribal · verificación de cambio de monto',
      payer_email: payer,
      back_url: 'https://cribal.uy/plan',
      external_reference: `mp-amount-check:${Date.now()}`,
      auto_recurring: { frequency: 1, frequency_type: 'months', transaction_amount: 1539.45, currency_id: 'UYU' },
      status: 'pending',
    })
  }
  const base = preapproval.auto_recurring?.transaction_amount ?? 1539.45
  console.log(`[MP-AMOUNT] preapproval ${preapproval.id} status=${preapproval.status} monto=${base} próximo cobro=${preapproval.next_payment_date ?? '—'}`)

  for (const [label, factor] of [['+2%', 1.02], ['+30%', 1.3], ['×3', 3]] as const) {
    const amount = Math.round(base * factor * 100) / 100
    try {
      const updated = await client.updatePreapproval(preapproval.id, { auto_recurring: { transaction_amount: amount, currency_id: 'UYU' } })
      console.log(`[MP-AMOUNT] ${label} → ${amount}: OK (MP devuelve ${updated.auto_recurring?.transaction_amount ?? '—'})`)
    } catch (error) {
      report(`${label} → ${amount}`, error)
    }
  }
  if (!existing) {
    await client.updatePreapproval(preapproval.id, { status: 'cancelled' }).catch((e: unknown) => report('cancelar', e))
    console.log(`[MP-AMOUNT] preapproval ${preapproval.id} cancelado`)
  }
}

main().catch((error: unknown) => {
  console.error(error)
  process.exitCode = 1
})
