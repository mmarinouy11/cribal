// PAG1: a thin client for the Mercado Pago API (subscriptions without a plan:
// /preapproval; their charges: /authorized_payments; payments: /v1/payments).
// Cribal never sees card data: the payer authorizes the card on Mercado Pago's
// page (init_point). `fetch` is injectable so tests never hit the network.

const MP_API = 'https://api.mercadopago.com'

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>

export interface MpAutoRecurring {
  frequency: number
  frequency_type: 'months'
  transaction_amount: number
  currency_id: string
  start_date?: string
  end_date?: string
}

export interface MpPreapprovalInput {
  reason: string
  payer_email: string
  back_url: string
  external_reference: string
  auto_recurring: MpAutoRecurring
  status: 'pending'
}

/** The fields of a preapproval Cribal reads (the API returns more). */
export interface MpPreapproval {
  id: string
  status: string // pending | authorized | paused | cancelled
  init_point?: string
  sandbox_init_point?: string
  external_reference?: string | null
  payer_email?: string
  next_payment_date?: string | null
  auto_recurring?: Partial<MpAutoRecurring>
}

/** A charge of a preapproval (GET /authorized_payments/{id}). */
export interface MpAuthorizedPayment {
  id: number | string
  preapproval_id: string
  status: string // scheduled | processed | recycling | cancelled
  transaction_amount?: number
  currency_id?: string
  date_created?: string
  debit_date?: string
  last_modified?: string
  payment?: { id?: number | string; status?: string; status_detail?: string } | null
  rejection_code?: string | null
}

export interface MpPayment {
  id: number | string
  status: string
  status_detail?: string
  transaction_amount?: number
  currency_id?: string
  date_approved?: string | null
  date_created?: string
  external_reference?: string | null
  metadata?: Record<string, unknown> | null
}

/** A non-2xx answer, with the body Mercado Pago returned (for the check script and the logs). */
export class MpApiError extends Error {
  constructor(
    readonly status: number,
    readonly body: unknown
  ) {
    super(`Mercado Pago respondió ${status}: ${typeof body === 'string' ? body : JSON.stringify(body)}`)
  }
}

export interface MpClient {
  createPreapproval(input: MpPreapprovalInput): Promise<MpPreapproval>
  getPreapproval(id: string): Promise<MpPreapproval>
  updatePreapproval(id: string, patch: { status?: 'cancelled' | 'paused' | 'authorized'; auto_recurring?: Partial<MpAutoRecurring> }): Promise<MpPreapproval>
  getAuthorizedPayment(id: string): Promise<MpAuthorizedPayment>
  getPayment(id: string): Promise<MpPayment>
}

export function mpClient(accessToken: string | undefined = process.env.MP_ACCESS_TOKEN, fetchImpl: FetchLike = fetch): MpClient {
  async function call<T>(method: 'GET' | 'POST' | 'PUT', path: string, body?: unknown): Promise<T> {
    if (!accessToken) throw new Error('Falta MP_ACCESS_TOKEN')
    const response = await fetchImpl(`${MP_API}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
        ...(method === 'POST' ? { 'X-Idempotency-Key': crypto.randomUUID() } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(20_000),
    })
    const text = await response.text()
    let parsed: unknown = text
    try {
      parsed = text ? JSON.parse(text) : null
    } catch {
      // keep the raw text
    }
    if (!response.ok) throw new MpApiError(response.status, parsed)
    return parsed as T
  }
  return {
    createPreapproval: (input) => call<MpPreapproval>('POST', '/preapproval', input),
    getPreapproval: (id) => call<MpPreapproval>('GET', `/preapproval/${encodeURIComponent(id)}`),
    updatePreapproval: (id, patch) => call<MpPreapproval>('PUT', `/preapproval/${encodeURIComponent(id)}`, patch),
    getAuthorizedPayment: (id) => call<MpAuthorizedPayment>('GET', `/authorized_payments/${encodeURIComponent(id)}`),
    getPayment: (id) => call<MpPayment>('GET', `/v1/payments/${encodeURIComponent(id)}`),
  }
}

/** The checkout link to send the payer to: the sandbox one in sandbox when MP returns it. */
export function checkoutUrl(preapproval: MpPreapproval, env: 'sandbox' | 'production'): string | null {
  if (env === 'sandbox' && preapproval.sandbox_init_point) return preapproval.sandbox_init_point
  return preapproval.init_point ?? preapproval.sandbox_init_point ?? null
}
