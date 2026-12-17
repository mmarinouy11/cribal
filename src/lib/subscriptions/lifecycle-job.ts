import { prisma } from '@/lib/db/prisma'
import { runUnscoped } from '@/lib/db/unscoped'
import { isBillingEnabled } from '@/lib/billing/config'
import { getSiteUrl } from '@/lib/site-url'
import { hasLiveBillingSubscription } from '@/lib/billing/queries'
import { buildTrialExpired, buildTrialReminder, sendTrialEmail } from '@/lib/email/subscription'
import {
  dueReminder,
  expiryPatch,
  isTrialDue,
  reminderSentPatch,
  shouldAutoExtend,
  trialDaysLeft,
  type SubscriptionPatch,
} from './rules'

// Daily subscription job (09:00 Montevideo, separate from the 12:00 criba):
// trial reminders 7/3/1 days before the end, the one-time EMPRESA extension,
// expiry + "Tu prueba terminó". Idempotent: every email is stamped (*SentAt)
// only after it was sent, so a failed send is retried the next day.

const TAG = '[CRIBAL][SUBS]'

/** Send, returning whether it went out (failures are logged and retried tomorrow). */
async function trySend(to: string[], send: () => Promise<void>, what: string, orgId: string): Promise<boolean> {
  if (to.length === 0) return false
  try {
    await send()
    return true
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    console.error(`${TAG} No se pudo enviar ${what} org=${orgId}: ${message}`)
    return false
  }
}

/** New relevant opportunity (pipeline, score ≥ the company's minimum) since `since`. */
async function hadRelevantOpportunity(organizationId: string, since: Date): Promise<boolean> {
  const companies = await prisma.companyConfig.findMany({
    where: { organizationId },
    select: { id: true, minimumScore: true },
  })
  for (const company of companies) {
    const count = await prisma.opportunity.count({
      where: {
        companyId: company.id,
        source: 'pipeline',
        createdAt: { gte: since },
        score: { gte: company.minimumScore },
      },
    })
    if (count > 0) return true
  }
  return false
}

export interface LifecycleSummary {
  reminders: number
  extended: number
  expired: number
  errors: number
}

export async function runSubscriptionLifecycle(now: Date = new Date()): Promise<LifecycleSummary> {
  return runUnscoped('subscriptions: daily trial lifecycle across all organizations (system code)', () =>
    runLifecycle(now)
  )
}

async function runLifecycle(now: Date): Promise<LifecycleSummary> {
  const summary: LifecycleSummary = { reminders: 0, extended: 0, expired: 0, errors: 0 }
  const subscriptions = await prisma.subscription.findMany({
    // Trials, plus expired ones whose notice did not go out yet (retry).
    where: { OR: [{ status: 'TRIALING' }, { status: 'EXPIRED', expiredNoticeSentAt: null }] },
    include: {
      organization: {
        select: {
          id: true,
          name: true,
          memberships: { where: { role: 'OWNER' }, select: { user: { select: { email: true } } } },
        },
      },
    },
  })
  console.log(`${TAG} Revisando ${subscriptions.length} prueba(s)`)
  const billingEnabled = isBillingEnabled()
  // PAG1: with card billing on, the trial e-mails' button is "Suscribirme".
  const subscribeUrl = billingEnabled ? `${getSiteUrl()}/plan` : null

  for (const sub of subscriptions) {
    const org = sub.organization
    const owners = org.memberships.map((m) => m.user.email)
    try {
      if (sub.status === 'EXPIRED') {
        const sent = await trySend(
          owners,
          () => sendTrialEmail(owners, buildTrialExpired({ organizationName: org.name, courtesy: sub.courtesy, subscribeUrl })),
          'aviso de prueba terminada (reintento)',
          org.id
        )
        if (sent) await prisma.subscription.update({ where: { id: sub.id }, data: { expiredNoticeSentAt: now } })
        continue
      }
      // PAG1: a trial with a card subscription that will charge at its end is
      // neither reminded nor expired: the billing job activates it.
      if (billingEnabled && (await hasLiveBillingSubscription(org.id))) continue
      if (isTrialDue(sub, now)) {
        // Courtesy accounts never extend: skip the opportunity check for them.
        const relevant = shouldAutoExtend(sub, false) ? await hadRelevantOpportunity(org.id, sub.createdAt) : true
        const patch: SubscriptionPatch = expiryPatch(sub, relevant, now)
        if (patch.status === 'EXPIRED') {
          const sent =
            !sub.expiredNoticeSentAt &&
            (await trySend(
              owners,
              () => sendTrialEmail(owners, buildTrialExpired({ organizationName: org.name, courtesy: sub.courtesy, subscribeUrl })),
              'aviso de prueba terminada',
              org.id
            ))
          if (sent) patch.expiredNoticeSentAt = now
          summary.expired++
          console.log(`${TAG} expirada org=${org.id} plan=${sub.plan} courtesy=${sub.courtesy}`)
        } else {
          summary.extended++
          console.log(`${TAG} extendida 7 días org=${org.id} (sin oportunidades relevantes en la prueba)`)
        }
        await prisma.subscription.update({ where: { id: sub.id }, data: patch })
        continue
      }

      const reminder = dueReminder(sub, now)
      if (reminder !== null && sub.trialEndsAt) {
        const daysLeft = trialDaysLeft(sub.trialEndsAt, now) ?? reminder
        const trialEndsAt = sub.trialEndsAt
        const sent = await trySend(
          owners,
          () =>
            sendTrialEmail(
              owners,
              buildTrialReminder({ organizationName: org.name, trialEndsAt, daysLeft, courtesy: sub.courtesy, subscribeUrl })
            ),
          `recordatorio ${reminder}d`,
          org.id
        )
        // Stamp only when it went out (or there is nobody to send it to).
        if (sent || owners.length === 0) {
          await prisma.subscription.update({ where: { id: sub.id }, data: reminderSentPatch(reminder, sub, now) })
          summary.reminders++
          console.log(`${TAG} recordatorio ${reminder}d org=${org.id} a ${owners.length} dueño(s)`)
        }
      }
    } catch (error) {
      summary.errors++
      const message = error instanceof Error ? error.message : String(error)
      console.error(`${TAG} Error con org=${org.id}: ${message}`)
    }
  }
  console.log(
    `${TAG} Listo — recordatorios=${summary.reminders} extendidas=${summary.extended} expiradas=${summary.expired} errores=${summary.errors}`
  )
  return summary
}
