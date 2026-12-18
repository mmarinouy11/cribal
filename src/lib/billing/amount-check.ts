// PAG1.3 / PAG1.6: the Mercado Pago amount-change probe behind
// `npm run billing:mp-amount-check`. It PUTs +2%, +30% and ×3 on a sandbox
// preapproval and ALWAYS puts back the amount it had at the start (finally),
// reporting it; `--restore <monto>` only sets an amount by hand (to fix a
// preapproval a run left changed). The client and the log are injected (tests).

import { MpApiError, type MpClient, type MpPreapproval } from './mp-client'

export type Log = (line: string) => void

const PROBES = [
  ['+2%', 1.02],
  ['+30%', 1.3],
  ['×3', 3],
] as const

function round2(value: number): number {
  return Math.round(value * 100) / 100
}

function failure(error: unknown): string {
  if (error instanceof MpApiError) return `RECHAZADO HTTP ${error.status} ${JSON.stringify(error.body)}`
  return `ERROR ${error instanceof Error ? error.message : String(error)}`
}

/** The command that sets a preapproval's amount by hand. */
export function restoreCommand(preapprovalId: string, amount: number): string {
  return `MP_ACCESS_TOKEN=TEST-… npm run billing:mp-amount-check -- --pre ${preapprovalId} --restore ${amount}`
}

/** Set the amount (same currency); true when Mercado Pago accepted it. */
export async function setAmount(client: MpClient, preapproval: MpPreapproval, amount: number, log: Log, label: string): Promise<boolean> {
  const currency = preapproval.auto_recurring?.currency_id ?? 'UYU'
  try {
    const updated = await client.updatePreapproval(preapproval.id, { auto_recurring: { transaction_amount: amount, currency_id: currency } })
    const now = updated.auto_recurring?.transaction_amount
    log(`[MP-AMOUNT] ${label} → ${amount}: OK${typeof now === 'number' && now !== amount ? ` (MP devuelve ${now})` : ''}`)
    return true
  } catch (error) {
    log(`[MP-AMOUNT] ${label} → ${amount}: ${failure(error)}`)
    return false
  }
}

/**
 * The probe on an existing preapproval. Whatever happens in between, the
 * original amount is put back; if that fails, the amount it was left at and
 * the command to fix it are printed. Returns whether it ended restored.
 */
export async function probeAmountChanges(client: MpClient, preapproval: MpPreapproval, log: Log): Promise<boolean> {
  const original = preapproval.auto_recurring?.transaction_amount
  if (typeof original !== 'number') throw new Error(`El preapproval ${preapproval.id} no tiene auto_recurring.transaction_amount`)
  log(`[MP-AMOUNT] preapproval ${preapproval.id} status=${preapproval.status} monto=${original} próximo cobro=${preapproval.next_payment_date ?? '—'}`)
  let lastAccepted = original
  try {
    for (const [label, factor] of PROBES) {
      const amount = round2(original * factor)
      if (await setAmount(client, preapproval, amount, log, label)) lastAccepted = amount
    }
  } finally {
    if (lastAccepted === original) {
      log(`[MP-AMOUNT] restaurado → ${original}: OK (ningún cambio fue aceptado)`)
    } else if (!(await setAmount(client, preapproval, original, log, 'restaurado'))) {
      log(`[MP-AMOUNT] ATENCIÓN: no se pudo restaurar. El preapproval ${preapproval.id} quedó en ${lastAccepted} (tenía ${original}).`)
      log(`[MP-AMOUNT] Para corregirlo: ${restoreCommand(preapproval.id, original)}`)
      return false
    }
  }
  return true
}

/** Parse `--pre <id>` and `--restore <monto>`. */
export function parseAmountCheckArgs(argv: string[]): { preapprovalId: string | null; restore: number | null } {
  const value = (name: string) => {
    const i = argv.indexOf(name)
    return i >= 0 ? argv[i + 1] ?? '' : null
  }
  const pre = value('--pre')
  const restoreRaw = value('--restore')
  let restore: number | null = null
  if (restoreRaw !== null) {
    restore = Number(restoreRaw.replace(',', '.'))
    if (!Number.isFinite(restore) || restore <= 0) throw new Error(`Monto inválido para --restore: "${restoreRaw}"`)
    restore = round2(restore)
  }
  if (pre === '') throw new Error('Falta el id después de --pre')
  return { preapprovalId: pre, restore }
}
