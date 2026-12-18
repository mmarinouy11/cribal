// Run with: npm test (ts-node + Node's built-in test runner).

import assert from 'node:assert/strict'
import test from 'node:test'
import { parseAmountCheckArgs, probeAmountChanges, setAmount } from '../amount-check'
import { MpApiError, type MpClient, type MpPreapproval } from '../mp-client'

const PRE = 'pre-sandbox-1'

/** A Mercado Pago double that keeps the amount; `reject(amount)` refuses a PUT. */
function mpWith(amount: number, reject: (amount: number) => boolean = () => false) {
  const state: { amount: number; puts: number[] } = { amount, puts: [] }
  const preapproval = (): MpPreapproval => ({
    id: PRE,
    status: 'pending',
    auto_recurring: { transaction_amount: state.amount, currency_id: 'UYU', frequency: 1, frequency_type: 'months' },
  })
  const client: MpClient = {
    async createPreapproval() {
      throw new Error('not used')
    },
    async getPreapproval() {
      return preapproval()
    },
    async updatePreapproval(_id, patch) {
      const next = patch.auto_recurring?.transaction_amount
      if (typeof next === 'number') {
        state.puts.push(next)
        if (reject(next)) throw new MpApiError(400, { message: 'invalid amount' })
        state.amount = next
      }
      return preapproval()
    },
    async getAuthorizedPayment() {
      throw new Error('not used')
    },
    async getPayment() {
      throw new Error('not used')
    },
  }
  return { client, state, preapproval }
}

test('the probe always ends with the original amount and says so', async () => {
  const mp = mpWith(1470.82)
  const lines: string[] = []
  const ok = await probeAmountChanges(mp.client, mp.preapproval(), (l) => void lines.push(l))
  assert.equal(ok, true)
  assert.deepEqual(mp.state.puts, [1500.24, 1912.07, 4412.46, 1470.82])
  assert.equal(mp.state.amount, 1470.82)
  assert.equal(lines.at(-1), '[MP-AMOUNT] restaurado → 1470.82: OK')
})

test('restored even when a probe throws midway (finally)', async () => {
  const mp = mpWith(1470.82)
  let calls = 0
  const flaky: MpClient = {
    ...mp.client,
    async updatePreapproval(id, patch) {
      calls++
      if (calls === 2) throw new Error('socket hang up')
      return mp.client.updatePreapproval(id, patch)
    },
  }
  await probeAmountChanges(flaky, mp.preapproval(), () => undefined)
  assert.equal(mp.state.amount, 1470.82)
})

test('a failed restore says where it was left and how to fix it', async () => {
  const mp = mpWith(1470.82, (amount) => amount === 1470.82)
  const lines: string[] = []
  const ok = await probeAmountChanges(mp.client, mp.preapproval(), (l) => void lines.push(l))
  assert.equal(ok, false)
  assert.equal(mp.state.amount, 4412.46)
  assert.ok(lines.some((l) => l.includes(`quedó en 4412.46 (tenía 1470.82)`)))
  assert.ok(lines.some((l) => l.includes(`npm run billing:mp-amount-check -- --pre ${PRE} --restore 1470.82`)))
})

test('--restore sets an amount by hand (the sandbox one left at 4412.46)', async () => {
  assert.deepEqual(parseAmountCheckArgs(['--pre', PRE, '--restore', '1470,82']), { preapprovalId: PRE, restore: 1470.82 })
  assert.deepEqual(parseAmountCheckArgs([]), { preapprovalId: null, restore: null })
  assert.throws(() => parseAmountCheckArgs(['--restore', 'x']), /Monto inválido/)
  const mp = mpWith(4412.46)
  const lines: string[] = []
  assert.equal(await setAmount(mp.client, mp.preapproval(), 1470.82, (l) => void lines.push(l), 'fijado a mano'), true)
  assert.equal(mp.state.amount, 1470.82)
  assert.deepEqual(lines, ['[MP-AMOUNT] fijado a mano → 1470.82: OK'])
})
