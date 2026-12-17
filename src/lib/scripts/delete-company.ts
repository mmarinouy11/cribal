import 'dotenv/config'
import { prisma, type DbTransaction } from '../db/prisma'
import { defaultBillingDeps, syncSocioAmount } from '../billing/service'
import {
  COMPANY_DELETE_STEPS,
  orderingViolations,
  type CompanyDeleteStep,
} from '../orgs/delete-company-plan'

/**
 * Operator script: permanently delete a company and every row that depends on
 * it, in FK-safe order (orgs/delete-company-plan.ts), inside ONE transaction —
 * a failure part-way rolls everything back. The organization is removed too
 * when this was its last company. DRY-RUN by default.
 *
 *   npm run delete:company -- <companyId>             # dry run: counts only
 *   npm run delete:company -- <companyId> --confirm   # deletes
 */

const TAG = '[CRIBAL][ADMIN]'

/** Count (dry run) or delete (confirm) the rows of one step for the company. */
async function runStep(
  db: DbTransaction,
  step: CompanyDeleteStep,
  companyId: string,
  organizationId: string | null,
  apply: boolean
): Promise<number> {
  const byCompany = { companyId }
  const byOpportunityChat = { chat: { companyId } }
  switch (step) {
    case 'chatMessages':
      return apply
        ? (await db.chatMessage.deleteMany({ where: byOpportunityChat })).count
        : db.chatMessage.count({ where: byOpportunityChat })
    case 'pliegoChats':
      return apply ? (await db.pliegoChat.deleteMany({ where: byCompany })).count : db.pliegoChat.count({ where: byCompany })
    case 'proposalChatMessages':
      return apply
        ? (await db.proposalChatMessage.deleteMany({ where: byOpportunityChat })).count
        : db.proposalChatMessage.count({ where: byOpportunityChat })
    case 'proposalChats':
      return apply ? (await db.proposalChat.deleteMany({ where: byCompany })).count : db.proposalChat.count({ where: byCompany })
    case 'proposals':
      return apply ? (await db.proposal.deleteMany({ where: byCompany })).count : db.proposal.count({ where: byCompany })
    case 'marketAnalyses':
      return apply ? (await db.marketAnalysis.deleteMany({ where: byCompany })).count : db.marketAnalysis.count({ where: byCompany })
    case 'opportunities':
      return apply ? (await db.opportunity.deleteMany({ where: byCompany })).count : db.opportunity.count({ where: byCompany })
    case 'rawPublications':
      return apply
        ? (await db.rawPublication.deleteMany({ where: { run: { companyId } } })).count
        : db.rawPublication.count({ where: { run: { companyId } } })
    case 'runs':
      return apply ? (await db.run.deleteMany({ where: byCompany })).count : db.run.count({ where: byCompany })
    case 'failedTenders':
      return apply ? (await db.failedTender.deleteMany({ where: byCompany })).count : db.failedTender.count({ where: byCompany })
    case 'niches':
      return apply ? (await db.niche.deleteMany({ where: byCompany })).count : db.niche.count({ where: byCompany })
    case 'companyProfile':
      return apply ? (await db.companyProfile.deleteMany({ where: byCompany })).count : db.companyProfile.count({ where: byCompany })
    case 'users':
      return apply ? (await db.user.deleteMany({ where: byCompany })).count : db.user.count({ where: byCompany })
    case 'companyConfig':
      if (apply) await db.companyConfig.delete({ where: { id: companyId } })
      return 1
    case 'organization': {
      if (!organizationId) return 0
      // Other companies of the same organization (this one excluded).
      const others = await db.companyConfig.count({
        where: { organizationId, NOT: { id: companyId } },
      })
      if (others > 0) return 0
      if (apply) await db.organization.delete({ where: { id: organizationId } })
      return 1
    }
  }
}

async function main(): Promise<void> {
  const args = process.argv.slice(2)
  const apply = args.includes('--confirm')
  const companyId = args.find((arg) => !arg.startsWith('--'))

  if (!companyId) {
    console.error('Uso: npm run delete:company -- <companyId> [--confirm]')
    process.exitCode = 1
    return
  }

  const violations = orderingViolations(COMPANY_DELETE_STEPS)
  if (violations.length > 0) throw new Error(`Orden de borrado inválido: ${violations.join('; ')}`)

  const company = await prisma.companyConfig.findUnique({
    where: { id: companyId },
    select: { id: true, companyName: true, organizationId: true },
  })
  if (!company) {
    console.error(`${TAG} Empresa ${companyId} no encontrada`)
    process.exitCode = 1
    return
  }

  // PAG1: card subscriptions and their charges (invoices) hang off the company
  // that subscribed; deleting it would erase that history.
  const billing = await prisma.billingSubscription.count({ where: { companyId: company.id } })
  if (billing > 0) {
    console.error(
      `${TAG} La empresa tiene ${billing} suscripción(es) con tarjeta (Mercado Pago). Cancelalas y resolvé su facturación antes de eliminarla.`
    )
    process.exitCode = 1
    return
  }

  const counts: [CompanyDeleteStep, number][] = []
  if (apply) {
    await prisma.$transaction(
      async (tx) => {
        for (const step of COMPANY_DELETE_STEPS) {
          counts.push([step, await runStep(tx, step, company.id, company.organizationId, true)])
        }
      },
      { timeout: 60000 }
    )
    console.log(`${TAG} Empresa "${company.companyName}" (${company.id}) eliminada. Filas eliminadas:`)
    // PAG1: one client fewer → the Socio card amount from the next charge.
    if (company.organizationId) await syncSocioAmount(defaultBillingDeps(), company.organizationId)
  } else {
    await prisma.$transaction(async (tx) => {
      for (const step of COMPANY_DELETE_STEPS) {
        counts.push([step, await runStep(tx, step, company.id, company.organizationId, false)])
      }
    })
    console.log(
      `${TAG} DRY-RUN — se eliminaría la empresa "${company.companyName}" (${company.id}) con:`
    )
  }
  for (const [step, n] of counts) console.log(`  ${step.padEnd(22)} ${n}`)
  if (!apply) console.log(`${TAG} Volvé a correr con --confirm para ejecutar la eliminación.`)
}

main()
  .catch((error) => {
    console.error(`${TAG} Eliminación falló (nada se borró):`, error)
    process.exitCode = 1
  })
  .finally(() => prisma.$disconnect())
