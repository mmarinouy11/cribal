import 'dotenv/config'
import { mpClient } from '../billing/mp-client'
import { parseAmountCheckArgs, probeAmountChanges, setAmount } from '../billing/amount-check'

/**
 * PAG1.3: does Mercado Pago restrict changing a preapproval's amount?
 * With the SANDBOX credentials: PUTs auto_recurring.transaction_amount with
 * +2%, +30% and ×3, printing each answer, and ALWAYS restores the original
 * amount at the end (PAG1.6). Writes nothing to the database.
 *
 *   MP_ACCESS_TOKEN=TEST-… MP_TEST_PAYER_EMAIL=… npm run billing:mp-amount-check
 *       creates a pending UYU preapproval, probes it and cancels it
 *   … npm run billing:mp-amount-check -- --pre <preapproval id>   (or MP_CHECK_PREAPPROVAL_ID)
 *       probes an existing one (e.g. authorized by a test buyer)
 *   … npm run billing:mp-amount-check -- --pre <preapproval id> --restore 1470.82
 *       only sets that amount (fixes one a run left changed)
 */
async function main(): Promise<void> {
  if (!process.env.MP_ACCESS_TOKEN) throw new Error('Falta MP_ACCESS_TOKEN (credencial de sandbox)')
  const args = parseAmountCheckArgs(process.argv.slice(2))
  const client = mpClient()
  const existing = args.preapprovalId ?? process.env.MP_CHECK_PREAPPROVAL_ID?.trim() ?? null
  const log = (line: string) => console.log(line)

  if (args.restore !== null) {
    if (!existing) throw new Error('--restore necesita el preapproval: -- --pre <id> --restore <monto>')
    const preapproval = await client.getPreapproval(existing)
    log(`[MP-AMOUNT] preapproval ${preapproval.id} monto actual=${preapproval.auto_recurring?.transaction_amount ?? '—'}`)
    if (!(await setAmount(client, preapproval, args.restore, log, 'fijado a mano'))) process.exitCode = 1
    return
  }

  if (existing) {
    if (!(await probeAmountChanges(client, await client.getPreapproval(existing), log))) process.exitCode = 1
    return
  }

  const payer = process.env.MP_TEST_PAYER_EMAIL?.trim()
  if (!payer) throw new Error('Falta MP_TEST_PAYER_EMAIL (usuario de prueba comprador)')
  const created = await client.createPreapproval({
    reason: 'Cribal · verificación de cambio de monto',
    payer_email: payer,
    back_url: 'https://cribal.uy/plan',
    external_reference: `mp-amount-check:${Date.now()}`,
    auto_recurring: { frequency: 1, frequency_type: 'months', transaction_amount: 1470.82, currency_id: 'UYU' },
    status: 'pending',
  })
  try {
    if (!(await probeAmountChanges(client, created, log))) process.exitCode = 1
  } finally {
    await client
      .updatePreapproval(created.id, { status: 'cancelled' })
      .then(() => log(`[MP-AMOUNT] preapproval de prueba ${created.id} cancelado`))
      .catch((e: unknown) => log(`[MP-AMOUNT] no se pudo cancelar ${created.id}: ${e instanceof Error ? e.message : String(e)}`))
  }
}

main().catch((error: unknown) => {
  console.error(error)
  process.exitCode = 1
})
