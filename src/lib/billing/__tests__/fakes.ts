// Test doubles for the billing processor: an in-memory BillingRepo and a fake
// Mercado Pago client (no database, no network).

import type { BillingRepo, StoredEvent } from '../repo'
import type { MpAuthorizedPayment, MpClient, MpPreapproval } from '../mp-client'
import type { BillingSubRecord, OrgSubRecord, PaymentRecord } from '../transitions'

export interface MemoryPayment extends PaymentRecord {
  id: string
  companyId: string
  subscriptionId: string
  invoiceStatus: string
}

export function memoryRepo(seed: { subs?: (BillingSubRecord & { providerSubscriptionId: string | null })[]; orgs?: OrgSubRecord[] } = {}) {
  const subs = new Map((seed.subs ?? []).map((s) => [s.id, { ...s }]))
  const orgs = new Map((seed.orgs ?? []).map((o) => [o.organizationId, { ...o }]))
  const events = new Map<string, StoredEvent & { providerEventId: string; error: string | null }>()
  const payments = new Map<string, MemoryPayment>()
  let seq = 0
  const repo: BillingRepo = {
    async recordEvent(e) {
      const existing = [...events.values()].find((x) => x.providerEventId === e.providerEventId)
      if (existing) return { id: existing.id, duplicate: true }
      const id = `evt-${++seq}`
      events.set(id, { id, providerEventId: e.providerEventId, type: e.type, payload: e.payload, processedAt: null, error: null })
      return { id, duplicate: false }
    },
    async getEvent(id) {
      return events.get(id) ?? null
    },
    async markEvent(id, result) {
      const e = events.get(id)
      if (e) Object.assign(e, result)
    },
    async pendingEventIds() {
      return [...events.values()].filter((e) => !e.processedAt).map((e) => e.id)
    },
    async findSubscription(id) {
      return subs.get(id) ?? null
    },
    async findSubscriptionByProviderId(pid) {
      return [...subs.values()].find((s) => s.providerSubscriptionId === pid) ?? null
    },
    async updateSubscription(id, patch) {
      const s = subs.get(id)
      if (s) Object.assign(s, patch)
    },
    async providerId(id) {
      return subs.get(id)?.providerSubscriptionId ?? null
    },
    async isReplaced(id) {
      return [...subs.values()].some((s) => s.replacesId === id)
    },
    async organizationSubscriptions(orgId) {
      return [...subs.values()].filter((s) => s.organizationId === orgId).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
    },
    async billedOrganizationIds() {
      return [...new Set([...subs.values()].filter((s) => s.status !== 'pending').map((s) => s.organizationId))]
    },
    async syncableSubscriptionIds() {
      return [...subs.values()].filter((s) => (s.status === 'pending' || s.status === 'authorized') && s.providerSubscriptionId).map((s) => s.id)
    },
    async paymentStatus(pid) {
      return payments.get(pid)?.status ?? null
    },
    async savePayment(sub, payment) {
      const existing = payments.get(payment.providerPaymentId)
      const row: MemoryPayment = existing
        ? { ...existing, ...payment }
        : { ...payment, id: `pay-${++seq}`, companyId: sub.companyId, subscriptionId: sub.id, invoiceStatus: 'PENDING' }
      payments.set(payment.providerPaymentId, row)
      return { id: row.id }
    },
    async organization(orgId) {
      return orgs.get(orgId) ?? null
    },
    async updateOrganization(orgId, patch) {
      const o = orgs.get(orgId)
      if (o) Object.assign(o, patch)
    },
  }
  return { repo, subs, orgs, events, payments }
}

export function fakeMp(state: { preapprovals?: Record<string, MpPreapproval>; authorized?: Record<string, MpAuthorizedPayment> } = {}) {
  const preapprovals = { ...(state.preapprovals ?? {}) }
  const authorized = { ...(state.authorized ?? {}) }
  const updates: { id: string; patch: unknown }[] = []
  const client: MpClient = {
    async createPreapproval() {
      throw new Error('not used')
    },
    async getPreapproval(id) {
      const p = preapprovals[id]
      if (!p) throw new Error(`no preapproval ${id}`)
      return p
    },
    async updatePreapproval(id, patch) {
      updates.push({ id, patch })
      preapprovals[id] = { ...(preapprovals[id] ?? { id, status: 'pending' }), ...(patch.status ? { status: patch.status } : {}) }
      return preapprovals[id]
    },
    async getAuthorizedPayment(id) {
      const a = authorized[id]
      if (!a) throw new Error(`no authorized payment ${id}`)
      return a
    },
    async getPayment() {
      throw new Error('not used')
    },
  }
  return { client, preapprovals, authorized, updates }
}
