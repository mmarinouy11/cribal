'use server'

import { headers } from 'next/headers'
import { z } from 'zod'
import { LeadKind, Prisma } from '@prisma/client'
import { prisma } from '@/lib/db/prisma'
import { sendLeadConfirmation, notifyNewLead } from '@/lib/email/lead'

// Public landing lead capture. No session. Guards: honeypot field, a simple
// per-IP rate limit, and zod validation with Spanish messages. The lead is stored
// first; email sending is best-effort and never fails the request.

export interface LeadResult {
  ok: boolean
  error?: string
}

// ---------------------------------------------------------------------------
// Rate limit — best-effort, in-memory (per server instance). Max 5 per IP / hour.
// ---------------------------------------------------------------------------

const RATE_LIMIT_MAX = 5
const RATE_WINDOW_MS = 60 * 60 * 1000
const hits = new Map<string, number[]>()

function clientIp(): string {
  const h = headers()
  const fwd = h.get('x-forwarded-for')
  if (fwd) return fwd.split(',')[0]!.trim()
  return h.get('x-real-ip')?.trim() || 'unknown'
}

function rateLimited(ip: string): boolean {
  const now = Date.now()
  const recent = (hits.get(ip) ?? []).filter((t) => now - t < RATE_WINDOW_MS)
  if (recent.length >= RATE_LIMIT_MAX) {
    hits.set(ip, recent)
    return true
  }
  recent.push(now)
  hits.set(ip, recent)
  return false
}

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

const trimmedString = (max: number) => z.string().trim().max(max)
const consent = z.literal(true, { message: 'Tenés que aceptar que te contactemos por email.' })
const email = z.string().trim().toLowerCase().email('Ingresá un email válido.')

const utm = {
  utmSource: trimmedString(120).optional(),
  utmMedium: trimmedString(120).optional(),
  utmCampaign: trimmedString(120).optional(),
  referrer: trimmedString(500).optional(),
  // Honeypot: real users never fill this hidden field.
  website: z.string().optional(),
}

const newsletterSchema = z.object({
  email,
  rubro: trimmedString(120).optional(),
  consent,
  ...utm,
})

const contactSchema = z.object({
  name: trimmedString(120).min(1, 'Ingresá tu nombre.'),
  organization: trimmedString(160).optional(),
  email,
  message: trimmedString(2000).optional(),
  interestPlan: trimmedString(60).optional(),
  consent,
  ...utm,
})

// External input types: consent is a plain boolean (zod enforces it must be true
// at runtime, with a Spanish message). Using z.input here would force the literal
// `true` on callers, which the form checkboxes can't satisfy at the type level.
export interface LeadUtmInput {
  utmSource?: string
  utmMedium?: string
  utmCampaign?: string
  referrer?: string
  website?: string
}

export interface NewsletterInput extends LeadUtmInput {
  email: string
  rubro?: string
  consent: boolean
}

export interface ContactInput extends LeadUtmInput {
  name: string
  organization?: string
  email: string
  message?: string
  interestPlan?: string
  consent: boolean
}

function firstError(error: z.ZodError): string {
  return error.issues[0]?.message ?? 'Revisá los datos e intentá de nuevo.'
}

// ---------------------------------------------------------------------------
// Persistence + notifications
// ---------------------------------------------------------------------------

async function persistLead(
  kind: LeadKind,
  data: Omit<Prisma.LandingLeadCreateInput, 'kind'>
): Promise<void> {
  const base = { ...data, kind }
  await prisma.landingLead.upsert({
    where: { kind_email: { kind, email: data.email } },
    create: base,
    // Keep the first consent; refresh the rest of the fields on re-submit.
    update: { ...data },
  })
}

async function sendLeadEmails(
  kind: LeadKind,
  fields: Parameters<typeof notifyNewLead>[0]
): Promise<void> {
  // Email is best-effort: a failure must not lose the already-stored lead.
  try {
    await sendLeadConfirmation(kind, fields.email)
  } catch (error) {
    console.error('[CRIBAL][LEADS] confirmación falló:', error)
  }
  try {
    await notifyNewLead(fields)
  } catch (error) {
    console.error('[CRIBAL][LEADS] notificación falló:', error)
  }
}

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

export async function submitNewsletterLead(raw: NewsletterInput): Promise<LeadResult> {
  const parsed = newsletterSchema.safeParse(raw)
  if (!parsed.success) return { ok: false, error: firstError(parsed.error) }
  const input = parsed.data
  // Honeypot filled → pretend success, store nothing.
  if (input.website) return { ok: true }
  if (rateLimited(clientIp())) {
    return { ok: false, error: 'Demasiados intentos. Probá de nuevo en un rato.' }
  }

  try {
    await persistLead(LeadKind.NICHOS_NEWSLETTER, {
      email: input.email,
      rubro: input.rubro || null,
      consent: true,
      utmSource: input.utmSource || null,
      utmMedium: input.utmMedium || null,
      utmCampaign: input.utmCampaign || null,
      referrer: input.referrer || null,
    })
  } catch (error) {
    console.error('[CRIBAL][LEADS] no se pudo guardar el lead:', error)
    return { ok: false, error: 'No pudimos guardar tu suscripción. Probá de nuevo.' }
  }

  await sendLeadEmails(LeadKind.NICHOS_NEWSLETTER, {
    kind: LeadKind.NICHOS_NEWSLETTER,
    email: input.email,
    rubro: input.rubro || null,
  })
  return { ok: true }
}

export async function submitContactLead(raw: ContactInput): Promise<LeadResult> {
  const parsed = contactSchema.safeParse(raw)
  if (!parsed.success) return { ok: false, error: firstError(parsed.error) }
  const input = parsed.data
  if (input.website) return { ok: true }
  if (rateLimited(clientIp())) {
    return { ok: false, error: 'Demasiados intentos. Probá de nuevo en un rato.' }
  }

  try {
    await persistLead(LeadKind.CONTACT, {
      email: input.email,
      name: input.name || null,
      organization: input.organization || null,
      message: input.message || null,
      interestPlan: input.interestPlan || null,
      consent: true,
      utmSource: input.utmSource || null,
      utmMedium: input.utmMedium || null,
      utmCampaign: input.utmCampaign || null,
      referrer: input.referrer || null,
    })
  } catch (error) {
    console.error('[CRIBAL][LEADS] no se pudo guardar el contacto:', error)
    return { ok: false, error: 'No pudimos enviar tu mensaje. Probá de nuevo.' }
  }

  await sendLeadEmails(LeadKind.CONTACT, {
    kind: LeadKind.CONTACT,
    email: input.email,
    name: input.name || null,
    organization: input.organization || null,
    message: input.message || null,
    interestPlan: input.interestPlan || null,
  })
  return { ok: true }
}
