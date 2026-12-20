import { NextResponse } from 'next/server'
import { prisma } from '@/lib/db/prisma'
import { getRequestContext } from '@/lib/authz/request-context'
import { opportunityScope } from '@/lib/authz/records'
import { scopedWhere } from '@/lib/authz/guards'
import { ActionError, NotFoundError, runAction, type ActionResult } from '@/lib/authz/action-result'
import { loadOpportunityItems } from '@/lib/opportunities/load-items'
import { OfferReportFormatError, parseOfferReport, reportItemWarnings } from '@/lib/offer-report/parse'
import { saveOfferReport } from '@/lib/offer-report/store'
import { recomputeOutcome } from '@/lib/award-followup/results'
import { MAX_REPORT_BYTES, uploadProblem, type OfferReportUpload } from '@/lib/offer-report/upload'

// MKT3b: upload of the SICE "Reporte de comparación de ofertas" (.xlsx, up to
// 5 MB) for one opportunity. A route handler rather than a server action: the
// file exceeds the 1 MB body limit of server actions. Same access as "Mi
// cotización": MANAGE_COMPANY on the opportunity's company (the guard refuses
// the admin "ver como" view, a read-only plan and the viewer role). The file
// is parsed in memory and never stored; only its offers are.

export const runtime = 'nodejs'

export async function POST(request: Request, { params }: { params: { id: string } }): Promise<NextResponse> {
  const result: ActionResult<OfferReportUpload> = await runAction(async () => {
    const ctx = await getRequestContext()
    const scope = await opportunityScope(ctx, params.id, 'MANAGE_COMPANY')
    if (!scope) throw new NotFoundError('No encontramos esa oportunidad.')

    // Refuse an oversized body before reading it (multipart adds a little overhead).
    const declared = Number(request.headers.get('content-length') ?? 0)
    if (declared > MAX_REPORT_BYTES + 64 * 1024) throw new ActionError('INVALID', 'El archivo supera los 5 MB.')
    let file: FormDataEntryValue | null
    try {
      file = (await request.formData()).get('file')
    } catch {
      throw new ActionError('INVALID', 'No recibimos el archivo. Probá de nuevo.')
    }
    if (!(file instanceof File)) throw new ActionError('INVALID', 'No recibimos el archivo. Probá de nuevo.')
    const buffer = Buffer.from(await file.arrayBuffer())
    const problem = uploadProblem(file.name, buffer.length, buffer.subarray(0, 2))
    if (problem) throw new ActionError('INVALID', problem)

    let report
    try {
      report = parseOfferReport(buffer)
    } catch (error) {
      if (error instanceof OfferReportFormatError) throw new ActionError('INVALID', error.message)
      throw error
    }

    const opportunity = await prisma.opportunity.findFirst({
      where: scopedWhere(scope, { id: params.id }),
      select: { externalId: true, opportunityId: true, tenderItems: true },
    })
    if (!opportunity) throw new NotFoundError('No encontramos esa oportunidad.')
    const [callItems, profile] = await Promise.all([
      loadOpportunityItems(opportunity),
      prisma.companyProfile.findUnique({
        where: { companyId: scope.companyId },
        select: { legalName: true, company: { select: { companyName: true } } },
      }),
    ])
    const { own } = await saveOfferReport({
      scope,
      opportunityId: params.id,
      userId: ctx.userId,
      fileName: file.name,
      report,
      legalName: profile?.legalName ?? null,
      companyName: profile?.company.companyName ?? null,
    })
    // The result per item depends on which items the company offered on: recompute its outcome.
    await recomputeOutcome(scope.companyId, params.id)
    return {
      itemsCount: report.items.length,
      offersCount: report.offersCount,
      own,
      suppliers: [...new Set(report.items.flatMap((i) => i.offers.map((o) => o.supplierName)))],
      warnings: [...reportItemWarnings(report.items, callItems), ...report.warnings],
    }
  })
  // The outcome travels in the body (an ActionResult with a Spanish message), like a server action's.
  return NextResponse.json(result)
}
