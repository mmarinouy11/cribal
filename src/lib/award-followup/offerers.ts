import { OpportunityStatus } from '@prisma/client'
import { prisma } from '@/lib/db/prisma'
import { documentKind } from '@/lib/tender-conditions/document-kind'
import { extractDocumentLinks, type TenderDocument } from '@/lib/tender-conditions/documents'
import { readTenderDocuments } from '@/lib/tender-conditions/generate'
import { normalizeRut, openingTransition, parseOpeningRecord, type OpeningRecord } from './acta'

// MKT3a: find a call's opening record among its documents, store its offerers
// (shared, public data) and apply them to every company's opportunity. System
// code: the follow-up job runs it inside runUnscoped, and every write names the
// row's company explicitly.

// At most this many candidate documents are downloaded per check.
const MAX_ACTA_CANDIDATES = 3

/**
 * The documents that may be the opening record, most likely first: named as
 * one (acta_*), then clarifications and unnamed files — SICE publishes the
 * record as "aclar_llamado_<id>_<n>.pdf" too — newest (last listed) first.
 * Never the pliego, the pedido or annexes. Pure.
 */
export function actaCandidates(docs: readonly TenderDocument[]): TenderDocument[] {
  const usable = docs.filter((d) => !/\/Pliegos\//i.test(d.url))
  const named = usable.filter((d) => documentKind(d.name) === 'ACTA_APERTURA')
  const maybe = usable.filter((d) => ['ACLARACION', 'OTRO'].includes(documentKind(d.name))).reverse()
  return [...named, ...maybe].slice(0, MAX_ACTA_CANDIDATES)
}

/** Download the candidates one by one until one reads as an opening record with offerers. */
export async function findOpeningRecord(
  html: string
): Promise<{ record: OpeningRecord; documentName: string } | null> {
  for (const candidate of actaCandidates(extractDocumentLinks(html))) {
    const [read] = await readTenderDocuments([candidate])
    if (read?.kind !== 'ok' || read.doc.kind !== 'ACTA_APERTURA') continue
    const record = parseOpeningRecord(read.doc.text)
    if (record.offerers.length > 0) return { record, documentName: candidate.name }
  }
  return null
}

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

/**
 * Apply the stored offerers of a call: an opportunity of a company found in
 * the record, still before the bid (NUEVA / PROCESANDO / PENDIENTE_RESPUESTA),
 * moves to OFERTADA with origin "acta de apertura". Returns how many moved.
 */
export async function applyOfferers(
  tenderId: string,
  opportunities: readonly TenderOpportunity[]
): Promise<number> {
  const offerers = await prisma.tenderOfferer.findMany({ where: { globalTenderId: tenderId }, select: { rut: true } })
  if (offerers.length === 0) return 0
  let moved = 0
  for (const opp of opportunities) {
    if (openingTransition(opp.status, opp.companyRut, offerers) !== OpportunityStatus.OFERTADA) continue
    await prisma.opportunity.update({
      where: { id: opp.id, companyId: opp.companyId },
      data: { status: OpportunityStatus.OFERTADA, statusSource: 'ACTA_APERTURA', outcome: null },
    })
    moved++
  }
  if (moved > 0) {
    console.log(`[CRIBAL][SEGUIMIENTO] ${tenderId}: ${moved} oportunidad(es) pasan a Ofertada por el acta de apertura`)
  }
  return moved
}
