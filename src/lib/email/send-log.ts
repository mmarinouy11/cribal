import { prisma } from '@/lib/db/prisma'

// Idempotent sends: one e-mail of a kind per recipient per Montevideo day
// (email_sends, migration 37). The row is claimed BEFORE sending — a second
// run (restart, redeploy, manual run) finds it and skips — and released when
// the send fails, so a later run can retry.

export interface SendKey {
  /** Any case: stored lowercased. */
  recipient: string
  /** "MORNING", "DIGEST:<companyId>". */
  kind: string
  /** Montevideo "YYYY-MM-DD". */
  day: string
}

export interface SendLog {
  /** True when this call claimed the send; false when it was already claimed. */
  claim(key: SendKey): Promise<boolean>
  release(key: SendKey): Promise<void>
}

const norm = (key: SendKey): SendKey => ({ ...key, recipient: key.recipient.trim().toLowerCase() })

export const dbSendLog: SendLog = {
  async claim(key) {
    // ON CONFLICT DO NOTHING: 1 row inserted = claimed, 0 = already claimed (no error to log).
    const { count } = await prisma.emailSend.createMany({ data: [norm(key)], skipDuplicates: true })
    return count === 1
  },
  async release(key) {
    await prisma.emailSend.deleteMany({ where: norm(key) })
  },
}

/** The Montevideo calendar day of an instant, "YYYY-MM-DD". */
export function montevideoDay(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Montevideo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now)
}

/** Send at most once per key: 'duplicate' when already sent (or being sent) today. */
export async function sendOnce(log: SendLog, key: SendKey, send: () => Promise<void>): Promise<'sent' | 'duplicate'> {
  if (!(await log.claim(key))) return 'duplicate'
  try {
    await send()
  } catch (error) {
    await log.release(key).catch(() => undefined)
    throw error
  }
  return 'sent'
}

/** An in-memory log (tests, previews). */
export function memorySendLog(): SendLog & { keys: Set<string> } {
  const keys = new Set<string>()
  const id = (k: SendKey) => `${k.recipient.trim().toLowerCase()}|${k.kind}|${k.day}`
  return {
    keys,
    async claim(k) {
      if (keys.has(id(k))) return false
      keys.add(id(k))
      return true
    },
    async release(k) {
      keys.delete(id(k))
    },
  }
}
