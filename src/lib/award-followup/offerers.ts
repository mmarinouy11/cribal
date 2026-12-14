import { OpportunityStatus } from '@prisma/client'
import { prisma } from '@/lib/db/prisma'
import { normalizeRut, openingTransition, type OpeningRecord } from './acta'

// MKT3a: store the offerers of a call's opening record (found by acta-source.ts)
// (shared, public data) and apply them to every company's opportunity. System
// code: the follow-up job runs it inside runUnscoped, and every write names the
// row's company explicitly.

/** Store the offerers of a call (idempotent). Returns how many rows were new. */
export async function saveOfferers(tenderId: string, record: OpeningRecord, documentName: string): Promise<number> {
  const created = await prisma.tenderOfferer.createMany({
    data: record.offerers.map((o) => ({
      globalTenderId: tenderId,
      rut: o.rut,
      name: o.name,
      source: 'ACTA_APERTURA',
      openedAt: record.openedAt,
      documentName,
    })),
    skipDuplicates: true,
  })
  return created.count
}

/** Every company's opportunity on a call, with the company's RUT. */
export async function opportunitiesOnTender(tenderId: string) {
  const opportunities = await prisma.opportunity.findMany({
    where: { OR: [{ externalId: tenderId }, { opportunityId: `arce|${tenderId}` }] },
    select: {
      id: true,
      companyId: true,
      status: true,
      outcome: true,
      outcomeSource: true,
      company: { select: { profile: { select: { rut: true, legalName: true } } } },
    },
  })
  return opportunities.map((o) => ({
    id: o.id,
    companyId: o.companyId,
    status: o.status,
    outcome: o.outcome,
    outcomeSource: o.outcomeSource,
    companyRut: normalizeRut(o.company.profile?.rut),
    companyLegalName: o.company.profile?.legalName ?? null,
  }))
}

export type TenderOpportunity = Awaited<ReturnType<typeof opportunitiesOnTender>>[number]

/** Options of the apply steps: a dry run writes nothing and logs what it would do. */
export interface ApplyOptions {
  dryRun?: boolean
  /** Offerers to use instead of the stored ones (a dry run reads them from the record, unsaved). */
  offerers?: readonly { rut: string }[]
}

/** Log prefix of the follow-up, marked in a dry run. */
export function followUpTag(dryRun: boolean | undefined): string {
  return dryRun ? '[CRIBAL][SEGUIMIENTO][PRUEBA]' : '[CRIBAL][SEGUIMIENTO]'
}

/**
 * Apply the stored offerers of a call: an opportunity of a company found in
 * the record, still before the bid (NUEVA / PROCESANDO / PENDIENTE_RESPUESTA),
 * moves to OFERTADA with origin "acta de apertura". Returns how many moved.
 */
export async function applyOfferers(
  tenderId: string,
  opportunities: readonly TenderOpportunity[],
  options: ApplyOptions = {}
): Promise<number> {
  const offerers =
    options.offerers ?? (await prisma.tenderOfferer.findMany({ where: { globalTenderId: tenderId }, select: { rut: true } }))
  if (offerers.length === 0) return 0
  const tag = followUpTag(options.dryRun)
  let moved = 0
  for (const opp of opportunities) {
    const inActa = opp.companyRut !== null && offerers.some((o) => o.rut === opp.companyRut)
    if (options.dryRun) {
      console.log(
        `${tag} ${tenderId}: oportunidad ${opp.id} (empresa ${opp.companyId}, ${opp.status}, RUT ${opp.companyRut ?? 'sin cargar'}) ${inActa ? 'figura' : 'no figura'} en el acta`
      )
    }
    if (openingTransition(opp.status, opp.companyRut, offerers) !== OpportunityStatus.OFERTADA) continue
    if (!options.dryRun) {
      await prisma.opportunity.update({
        where: { id: opp.id, companyId: opp.companyId },
        data: { status: OpportunityStatus.OFERTADA, statusSource: 'ACTA_APERTURA', outcome: null },
      })
    }
    moved++
  }
  if (moved > 0) {
    console.log(`${tag} ${tenderId}: ${moved} oportunidad(es) ${options.dryRun ? 'pasarían' : 'pasan'} a Ofertada por el acta de apertura`)
  }
  return moved
}
