import Link from 'next/link'
import { ItemConditionsText } from '@/components/opportunity/item-conditions'
import { loadOpportunityItems } from '@/lib/opportunities/load-items'
import { propuestaSections } from '@/lib/opportunities/propuesta-sections'
import { SavedProposal } from '@/components/proposal/saved-proposal'
import { isLegacyWordUrl } from '@/lib/pliego/document-text'
import { UNKNOWN_CLOSING_LABEL, arceTenderId } from '@/lib/opportunities/closing-evidence'
import { notFound, redirect } from 'next/navigation'
import type { OpportunityStatus } from '@prisma/client'
import { prisma } from '@/lib/db/prisma'
import { getActiveCompany, getPageContext, loadOrgAccessLevel, recordPageAccess } from '@/lib/authz/request-context'
import { marketLaunchBlock, QUOTE_READ_ONLY_TOOLTIP } from '@/lib/market/launch'
import { QuoteSection } from '@/components/quote/quote-section'
import { ComplianceChecklist } from '@/components/compliance/compliance-checklist'
import { isCheckStatus } from '@/lib/compliance/checks'
import { validateQuoteAgainstConditions } from '@/lib/compliance/quote-validation'
import { coveredKeys } from '@/lib/compliance/coverage'
import { buildChecklist, reviewBase } from '@/lib/compliance/checklist'
import { loadQuoteLines } from '@/lib/quote/load'
import { quoteChangedAfterText } from '@/lib/proposal/stale'
import { FRAMEWORK_NOTICE, isFrameworkAgreement } from '@/lib/opportunities/framework'
import { quoteReferenceOf, type QuoteReference } from '@/lib/quote/quote'
import { scopedWhere } from '@/lib/authz/guards'
import { opportunityOwner } from '@/lib/authz/records'
import { NoAccess } from '@/components/ui/no-access'
import { CanManageProvider } from '@/components/company/read-only-context'
import { ManualOriginBadge } from '@/components/opportunity/add-arce-tender'
import { MANUAL_SOURCE } from '@/lib/opportunities/manual-add'
import { RecordCompanyBar } from '@/components/company/record-company-bar'
import { Card, CardBody } from '@/components/ui/card'
import { CategoryBadge } from '@/components/ui/category-badge'
import { Badge } from '@/components/ui/badge'
import { buttonClass } from '@/components/ui/button-styles'
import { OpportunityActions } from '@/components/opportunity/opportunity-actions'
import { OpportunityStepper } from '@/components/opportunity/opportunity-stepper'
import { effectiveStatus } from '@/lib/opportunities/active'
import { isTerminalOpportunity } from '@/lib/opportunities/opportunity-status'
import { LicitacionTimeline } from '@/components/opportunity/licitacion-timeline'
import { ConditionsPanel } from '@/components/opportunity/conditions-panel'
import { ProposalGenerator } from '@/components/proposal/proposal-generator'
import { DetailTabs, type DetailTab } from '@/components/opportunity/detail-tabs'
import { EnrichButton } from '@/components/opportunity/enrich-button'
import { MarketPanel, type ItemAnalysisView, type MarketAnalysisView } from '@/components/opportunity/market-panel'
import { jobState, readMarketDoc, refineItemMarket } from '@/lib/market/analysis-doc'
import { PliegoChat } from '@/components/opportunity/pliego-chat'
import { scoreColorClass } from '@/components/ui/score-badge'
import { isClosingInPast, formatClosingDateTime, formatWallDate } from '@/lib/dates'
import {
  fichaOpenState,
  fichaClosedBannerText,
  shouldDemotePrimaryCta,
} from '@/lib/opportunities/ficha-closing'
import { formatDateTime } from '@/lib/format'
import { opportunityObjeto, opportunitySubtitle } from '@/lib/opportunities/opportunity-labels'
import { closingCellLabel, CLOSING_TONE_CLASS } from '@/lib/opportunities/closing-cell'
import { cn } from '@/lib/cn'
import { parseConditions } from '@/lib/conditions'
import { loadTenderConditions } from '@/lib/tender-conditions/load'
import { reconcileOpening, wallIsoOf } from '@/lib/tender-conditions/requirements'
import { formatWallIso, keyDataFacts, usableConditions } from '@/lib/tender-conditions/view'
import { KeyDataCard } from '@/components/opportunity/key-data-card'
import { openingNotice } from '@/lib/award-followup/acta'
import { loadTenderFollowUp } from '@/lib/award-followup/load'
import { autoOutcomeReason, winnerComparisons, withReportPrices } from '@/lib/award-followup/view'
import { AperturaCard, OfferResultCard, ResultadoCard } from '@/components/opportunity/award-followup'
import { OfferReportSection } from '@/components/offer-report/offer-report-section'
import { loadOfferReport } from '@/lib/offer-report/load'
import { itemOfferStats, ownReportPrices, quoteFillPlan, summarizeItems, type ItemOfferStats } from '@/lib/offer-report/view'
import { prioritizeConditionsOnOpen } from '@/lib/tender-conditions/queue'
import type { ProposalBranding } from '@/lib/export/proposal-docx'
import { formatItemQuantity } from '@/lib/scraper/arce-parser'
import type {
  AdjudicationRecord,
  CompetitorProfile,
  PriceIntelligence,
} from '@/lib/scraper/market-intelligence'
import { AiMarkdown } from '@/components/ui/ai-markdown'
import { truncateSummary } from '@/lib/format'
import { withFallbackBuyers } from '@/lib/opportunities/buyer'

type SearchParams = { [key: string]: string | string[] | undefined }

function firstValue(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value
}

export default async function OpportunityDetailPage({
  params,
  searchParams,
}: {
  params: { id: string }
  searchParams: SearchParams
}) {
  const ctx = await getPageContext()

  // Any company the caller can access opens directly (M6: another company becomes
  // the active one silently); the admin "ver como" view goes back to the list
  // for another company; anyone else sees "no access".
  const ownerCompanyId = await opportunityOwner(params.id)
  if (!ownerCompanyId) notFound()
  const access = await recordPageAccess(ctx, ownerCompanyId)
  if (access.kind === 'other-company') redirect('/oportunidades')
  if (access.kind === 'no-access') return <NoAccess />
  const { scope } = access

  const stored = await prisma.opportunity.findFirst({
    where: scopedWhere(scope, { id: params.id }),
  })
  if (!stored) notFound()
  // A missing organismo is taken from global_tenders / the raw feed (display only).
  const [opportunity] = await withFallbackBuyers([stored])

  // ARCE's structured opening (or offer reception) date: the source of truth for the opening.
  const arceOpening = opportunity.openingDate ?? opportunity.closingDate

  // The call's shared pliego conditions; without them yet, ask for them first
  // in the queue (fire and forget — the panel polls until they are ready).
  const tenderConditions = await loadTenderConditions(opportunity).catch(() => null)
  const conditionsSettled =
    tenderConditions?.status === 'READY' ||
    tenderConditions?.status === 'NO_DOCUMENTS' ||
    tenderConditions?.status === 'RUNNING'
  if (!conditionsSettled) prioritizeConditionsOnOpen(arceTenderId(opportunity))

  // The pliego in Detalle: the overview is the header's subtitle, the opening
  // note goes under "Cierra", and ARCE's + the pliego's data form "Datos clave".
  const viewConditions = usableConditions(tenderConditions)
  const conditionsOverview = viewConditions?.overview ?? null
  const arceOpeningIso = arceOpening ? wallIsoOf(arceOpening) : null
  const openingInfo = viewConditions ? reconcileOpening(arceOpeningIso, viewConditions.dates.opening) : null
  const openingNote = openingInfo?.pliegoValue ? `El pliego indica ${formatWallIso(openingInfo.pliegoValue)}.` : null
  const keyData = keyDataFacts(
    {
      publicationDate: opportunity.publicationDate ? formatWallDate(opportunity.publicationDate) : null,
      clarifications: opportunity.clarificationsDate ? wallIsoOf(opportunity.clarificationsDate) : null,
      prorrogas: opportunity.prorrogasDate ? wallIsoOf(opportunity.prorrogasDate) : null,
      closing: opportunity.closingDate ? wallIsoOf(opportunity.closingDate) : null,
      opening: arceOpeningIso,
      electronic: opportunity.isElectronic,
      contactName: opportunity.contactName,
      contactEmail: opportunity.contactEmail,
      contactPhone: opportunity.contactPhone,
      pliegoUrl: opportunity.pliegoUrl,
    },
    viewConditions,
    tenderConditions?.status === 'PENDING' || tenderConditions?.status === 'RUNNING'
  )

  // "También en": the same ARCE tender in the caller's other companies.
  const otherIds = access.accessible.map((c) => c.id).filter((id) => id !== scope.companyId)
  const siblings = otherIds.length
    ? await prisma.opportunity.findMany({
        where: { opportunityId: opportunity.opportunityId, companyId: { in: otherIds } },
        select: { id: true, companyId: true },
      })
    : []
  const companyName = new Map(access.accessible.map((c) => [c.id, c.name]))
  const alsoIn = access.accessible
    .map((c) => siblings.find((s) => s.companyId === c.id))
    .filter((s) => s !== undefined)
    .map((s) => ({ id: s.id, companyName: companyName.get(s.companyId) ?? '—' }))

  const tabParam = firstValue(searchParams.tab)
  // OPP-MANUAL: arriving from "Agregar llamado de ARCE".
  const justAdded = firstValue(searchParams.agregada) === '1' && opportunity.source === MANUAL_SOURCE
  const tab: DetailTab =
    tabParam === 'mercado' || tabParam === 'propuesta' || tabParam === 'chat'
      ? tabParam
      : 'detalle'

  const [proposalRow, marketRow, chatRow, proposalChatRow, companyProfile] = await Promise.all([
    prisma.proposal.findFirst({
      where: scopedWhere(scope, { opportunityId: opportunity.id }),
      orderBy: { updatedAt: 'desc' },
    }),
    prisma.marketAnalysis.findFirst({
      where: scopedWhere(scope, { opportunityId: opportunity.id }),
      orderBy: { analyzedAt: 'desc' },
    }),
    prisma.pliegoChat.findUnique({
      where: {
        opportunityId_companyId: {
          opportunityId: opportunity.id,
          companyId: scope.companyId,
        },
      },
      include: { messages: { orderBy: { createdAt: 'asc' } } },
    }),
    prisma.proposalChat.findUnique({
      where: {
        opportunityId_companyId: {
          opportunityId: opportunity.id,
          companyId: scope.companyId,
        },
      },
      include: { messages: { orderBy: { createdAt: 'asc' } } },
    }),
    prisma.companyProfile.findUnique({
      where: { companyId: scope.companyId },
      select: {
        legalName: true,
        rut: true,
        logoUrl: true,
        brandColorPrimary: true,
        brandColorSecondary: true,
      },
    }),
  ])

  const chatMessages = chatRow?.messages ?? []

  const savedProposal: string | null = proposalRow?.fullText ?? null

  // The compliance checklist (Propuesta tab): the company's checks on the pliego's requirements.
  const requirementChecks =
    tab === 'propuesta'
      ? (
          await prisma.requirementCheck.findMany({
            where: scopedWhere(scope, { opportunityId: opportunity.id }),
            select: { requirementKey: true, status: true, note: true, updatedAt: true },
          })
        ).flatMap((c) =>
          isCheckStatus(c.status)
            ? [{ requirementKey: c.requirementKey, status: c.status, note: c.note, updatedAt: c.updatedAt.toISOString() }]
            : []
        )
      : []
  const proposalChatMessages = (proposalChatRow?.messages ?? []).map((m) => ({
    id: m.id,
    role: m.role,
    content: m.content,
  }))
  const proposalBranding: ProposalBranding = {
    legalName: companyProfile?.legalName ?? null,
    logoUrl: companyProfile?.logoUrl ?? null,
    brandColorPrimary: companyProfile?.brandColorPrimary ?? null,
    brandColorSecondary: companyProfile?.brandColorSecondary ?? null,
  }

  // The market analysis can be launched in any state; only access blocks it
  // (admin "ver como", read-only plan, read-only role).
  const marketBlock = marketLaunchBlock({
    canManage: access.canManage,
    adminView: (await getActiveCompany(ctx))?.mode === 'ADMIN_VIEW',
    planReadOnly: access.company
      ? (await loadOrgAccessLevel(access.company.organizationId)) === 'READ_ONLY'
      : false,
  })

  // Per-item analyses (MKT1, v2 document) and older ones (v1 arrays).
  const toItemAnalysis = (row: NonNullable<typeof marketRow>): ItemAnalysisView | null => {
    const doc = readMarketDoc(row.adjudications)
    if (!doc) return null
    return {
      id: row.id,
      // Outliers flagged and references recomputed when reading, so analyses
      // stored before the rule benefit without re-analysing.
      doc: { ...doc, items: doc.items.map(refineItemMarket) },
      state: jobState(doc, new Date()),
      competitors: Array.isArray(row.competitors) ? (row.competitors as unknown as CompetitorProfile[]) : [],
      summary: row.summary,
      analyzedAt: row.analyzedAt.toISOString(),
    }
  }
  const marketDoc = marketRow ? readMarketDoc(marketRow.adjudications) : null
  const itemAnalysis: ItemAnalysisView | null = marketRow ? toItemAnalysis(marketRow) : null
  // While a re-analysis runs (or after it failed), the last finished analysis
  // stays on screen: the Mercado tab dims it instead of blanking the page.
  let previousAnalysis: ItemAnalysisView | null = null
  if (marketRow && itemAnalysis && itemAnalysis.state !== 'done') {
    const older = await prisma.marketAnalysis.findMany({
      where: scopedWhere(scope, { opportunityId: opportunity.id, id: { not: marketRow.id } }),
      orderBy: { analyzedAt: 'desc' },
      take: 5,
    })
    previousAnalysis =
      older.map(toItemAnalysis).find((a): a is ItemAnalysisView => a !== null && a.state === 'done') ?? null
  }
  // References for the quote: the analysis on screen (the previous one during a re-run).
  const referenceAnalysis = itemAnalysis?.state === 'done' ? itemAnalysis : (previousAnalysis ?? itemAnalysis)

  // "Mi cotización" (MKT2): the company's lines and, per item, the market
  // reference they are compared with (null map = no per-item analysis yet).
  const quoteLines = await loadQuoteLines(scope, opportunity.id)

  // MKT3a: the call's opening record and adjudication (shared, public), as this company sees them.
  const followUp = await loadTenderFollowUp(
    scope,
    opportunity,
    { rut: companyProfile?.rut ?? null, legalName: companyProfile?.legalName ?? null },
    quoteLines
  )
  const openingAlert = openingNotice({
    status: opportunity.status,
    statusSource: opportunity.statusSource,
    companyRut: companyProfile?.rut ?? null,
    offerers: followUp.offerers,
    openedAt: followUp.openedAt,
  })
  const autoOutcomeTooltip =
    opportunity.outcome && opportunity.outcomeSource === 'AUTO'
      ? autoOutcomeReason(opportunity.outcome, followUp.awardStatus, followUp.results)
      : null
  const quoteReferences: Record<number, QuoteReference | null> | null = referenceAnalysis
    ? Object.fromEntries(referenceAnalysis.doc.items.map((m) => [m.item.itemNumber, quoteReferenceOf(m)]))
    : null
  const marketAnalysis: MarketAnalysisView | null =
    marketRow && !marketDoc && Array.isArray(marketRow.adjudications)
      ? {
          adjudications: marketRow.adjudications as unknown as AdjudicationRecord[],
          competitors: marketRow.competitors as unknown as CompetitorProfile[],
          priceRange: marketRow.priceRange as unknown as PriceIntelligence,
          summary: marketRow.summary,
          analyzedAt: marketRow.analyzedAt.toISOString(),
        }
      : null

  const scoreWidth = `${Math.max(0, Math.min(10, opportunity.score)) * 10}%`
  const closingHasPassed =
    opportunity.closingDate !== null && isClosingInPast(opportunity.closingDate)
  const effective = effectiveStatus(opportunity)
  // MKT3c: a closed call shows no checklist nor proposal editor; a saved proposal stays readable.
  const sections = propuestaSections(effective, savedProposal)
  // Closing summary for the header card (reuses the list's "Cierra" formatter).
  const now = new Date()
  // Closed, discarded or with an outcome: no countdown nor urgency, even with a future closing.
  const terminal = isTerminalOpportunity(opportunity)
  const closingCell = closingCellLabel(opportunity.closingDate, now, { terminal })
  // The visual timeline is only shown while the opportunity is being worked.
  const showTimeline = (
    ['PROCESANDO', 'PENDIENTE_RESPUESTA', 'OFERTADA'] as OpportunityStatus[]
  ).includes(opportunity.status)

  // Characteristics completed from global_tenders (source of truth).
  const items = await loadOpportunityItems(opportunity)
  // Open/closed badge and urgency derive from the closing date (not the stored
  // stage-gate reason, which stays "open signal" after the tender closes).
  // A CERRADA status (resolved in ARCE, or no date and old) is closed even
  // without a closing date — never "Llamado abierto".
  const rawOpenState = fichaOpenState(opportunity.stageGatePassed, opportunity.closingDate)
  const openState = opportunity.status === 'CERRADA' && rawOpenState === 'abierto' ? 'cerrado' : rawOpenState
  // "Cerró el <fecha>" only when that date is actually past (a call closed by
  // hand before its deadline must not read "cerró el" a future date).
  const closedBanner = fichaClosedBannerText(
    openState,
    opportunity.closingDate && closingHasPassed ? formatClosingDateTime(opportunity.closingDate) : null
  )
  const demotePrimaryCta = shouldDemotePrimaryCta(openState)
  // "Resultado de tu oferta" (Propuesta): once the call is closed or has a result.
  const showOfferResult =
    opportunity.status !== 'DESESTIMADA' &&
    (followUp.awardStatus !== null ||
      effective === 'CERRADA' ||
      (opportunity.status === 'OFERTADA' && closingHasPassed))

  // MKT3b: the SICE offers report the company uploaded (private to it), in Propuesta and Mercado.
  const offerReport = tab === 'propuesta' || tab === 'mercado' ? await loadOfferReport(scope, opportunity.id) : null
  const offerSummaries = offerReport ? summarizeItems(offerReport.lines) : []
  const fillableItems = offerReport?.ownSupplierName ? quoteFillPlan(offerSummaries, items, quoteLines).length : 0
  // "Ofertas presentadas": once there is an opening record, the company offered or the call closed.
  const showOfferReport =
    offerReport !== null || followUp.offerers.length > 0 || opportunity.status === 'OFERTADA' || effective === 'CERRADA'
  // MKT3c: the company's prices from its report where its quote has none, and the winner of each item it lost.
  const reportPrices = ownReportPrices(offerSummaries)
  const pricedResults = withReportPrices(followUp.results, reportPrices)
  const winners = winnerComparisons(pricedResults)
  const openingPositions = Object.fromEntries(
    offerSummaries.flatMap((s) => (s.ownPosition ? [[s.itemNumber, s.ownPosition] as const] : []))
  )

  // Mercado: the call's offers per item from the report, apart from the adjudications (MKT3b).
  const offerStats: Record<number, ItemOfferStats> = Object.fromEntries(
    offerSummaries.flatMap((s) => {
      const stats = itemOfferStats(s)
      return stats ? [[s.itemNumber, stats] as const] : []
    })
  )

  // "Mi cotización" against the pliego (READY conditions, trusted values only).
  const readyConditions = usableConditions(tenderConditions)
  const quoteValidation = validateQuoteAgainstConditions(readyConditions?.quoting ?? null, quoteLines, items, {
    quotingMissing: readyConditions?.quotingMissing === true,
  })
  // IN_PROPOSAL requirements the current text covers (the generator's excerpts, re-verified).
  const proposalCoverage = readyConditions ? coveredKeys(readyConditions.requirements, requirementChecks, savedProposal) : null
  // "Revisión antes de enviar" (under the text and before exporting): the
  // pliego's data, what the saved text does not mention, excluyentes pending.
  const proposalReviewBase =
    readyConditions && tab === 'propuesta'
      ? reviewBase(
          buildChecklist({
            conditions: readyConditions,
            arceOpening: arceOpening ? wallIsoOf(arceOpening) : null,
            checks: new Map(requirementChecks.map((c) => [c.requirementKey, { status: c.status, note: c.note }])),
            coverage: proposalCoverage ? { covered: new Set(proposalCoverage) } : null,
            proposalText: savedProposal,
          })
        )
      : undefined

  return (
    <CanManageProvider value={access.canManage}>
      <div className="space-y-6">
        <Link href="/oportunidades" className="text-sm text-[#0e7490] hover:underline">
          ← Volver a oportunidades
        </Link>

        <RecordCompanyBar
          companyName={access.showCompany && access.company ? access.company.name : null}
          switchTo={access.switchTo}
          alsoIn={alsoIn}
          hrefFor={(id) => `/oportunidades/${id}`}
        />

        {isFrameworkAgreement(opportunity) && (
          <p
            className="flex items-start gap-1.5 rounded-lg border border-[#bae6fd] bg-[#f0f9ff] px-3 py-2 text-sm text-[#0c4a6e]"
            role="note"
          >
            <i className="ti ti-info-circle mt-0.5 shrink-0" aria-hidden />
            {FRAMEWORK_NOTICE}
          </p>
        )}
        <DetailTabs opportunityId={opportunity.id} active={tab} chatCount={chatMessages.length} />

        {tab === 'detalle' && (
          <div className="space-y-6">
            <div className="space-y-6">
              <Card>
                <CardBody className="space-y-4">
                  {closedBanner && (
                    <div
                      className="-m-5 mb-0 flex items-start gap-2 rounded-t-xl border-b border-amber-200 bg-amber-50 px-5 py-3 text-sm text-[#92400e]"
                      role="status"
                    >
                      <i className="ti ti-lock mt-0.5 shrink-0 text-base" aria-hidden />
                      <span>{closedBanner}</span>
                    </div>
                  )}
                  <div>
                    <h1 className="text-xl font-bold text-[#0c1e3c]">
                      {opportunityObjeto(opportunity, 160)}
                    </h1>
                    <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-[#6b7280]">
                      <span>{opportunitySubtitle(opportunity)}</span>
                      {opportunity.source === MANUAL_SOURCE && <ManualOriginBadge />}
                    </p>
                    {justAdded && (
                      <p
                        className="mt-2 rounded-lg border border-[#bae6fd] bg-[#f0f9ff] px-3 py-2 text-sm text-[#0c4a6e]"
                        role="status"
                      >
                        Agregamos este llamado a tus oportunidades. Puntaje para tu empresa: {opportunity.score}/10.
                      </p>
                    )}
                    {conditionsOverview && <p className="mt-2 text-sm text-[#334155]">{conditionsOverview}</p>}
                    {!opportunity.closingDate && (
                      <p className="mt-2 text-sm font-medium text-[#b45309]">{UNKNOWN_CLOSING_LABEL}</p>
                    )}
                    {opportunity.closingDate &&
                      (closingCell.kind === 'future' ? (
                        terminal ? (
                          // Terminal: the date only, muted, no countdown nor urgency colour.
                          <p className="mt-2 text-sm font-medium text-[#64748b]">Cierre del llamado: {closingCell.primary}</p>
                        ) : (
                          <p className={cn('mt-2 text-sm font-medium', CLOSING_TONE_CLASS[closingCell.tone])}>
                            {closingCell.secondary}
                            {closingCell.secondary.startsWith('Cierra en') ? ` · ${closingCell.primary}` : ''}
                          </p>
                        )
                      ) : (
                        <p className="mt-2 text-sm font-medium text-[#64748b]">
                          Cerró {formatClosingDateTime(opportunity.closingDate)}
                        </p>
                      ))}
                    {openingNote && <p className="mt-0.5 text-xs text-[#64748b]">{openingNote}</p>}
                  </div>

                  <div className="flex flex-wrap gap-2">
                    <a
                      href={opportunity.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={buttonClass('primary', 'sm')}
                    >
                      Ver en ARCE →
                    </a>
                    <EnrichButton opportunityId={opportunity.id} />
                  </div>

                  <div className="border-t border-[#e0f2fe] pt-4">
                    {openState === 'adjudicacion' ? (
                      <Badge className="bg-red-100 text-red-700">
                        <i className="ti ti-circle-x mr-1" aria-hidden />
                        Adjudicación/cierre
                      </Badge>
                    ) : openState === 'cerrado' ? (
                      <Badge className="bg-[#f1f5f9] text-[#64748b]">
                        <i className="ti ti-lock mr-1" aria-hidden />
                        Llamado cerrado
                      </Badge>
                    ) : opportunity.closingDate === null ? (
                      <Badge className="bg-amber-50 text-amber-700">
                        <i className="ti ti-help-circle mr-1" aria-hidden />
                        Cierre sin informar
                      </Badge>
                    ) : (
                      <Badge className="bg-[#d1fae5] text-[#065f46]">
                        <i className="ti ti-circle-check mr-1" aria-hidden />
                        Llamado abierto
                      </Badge>
                    )}
                    {/* The stored stage-gate reason is an "open signal" from detection
                        time: keep it out of the way in a collapsed detail (hidden once
                        the tender is closed, where it would be stale). */}
                    {openState !== 'cerrado' && opportunity.stageGateReason && (
                      <details className="mt-2 text-sm text-[#6b7280]">
                        <summary className="cursor-pointer text-[#0e7490] hover:underline">
                          ¿Por qué lo detectamos así?
                        </summary>
                        <p className="mt-1">{opportunity.stageGateReason}</p>
                      </details>
                    )}

                    {/* Estado y acciones: one compact bar at the foot of the header. */}
                    <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <div className="flex flex-wrap items-center gap-2">
                      <OpportunityStepper
                        effectiveStatus={effective}
                        outcome={opportunity.outcome}
                        dismissReason={opportunity.dismissReason}
                      />
                      {autoOutcomeTooltip && (
                        <span
                          title={autoOutcomeTooltip}
                          className="cursor-help rounded-full border border-[#bae6fd] bg-[#f0f9ff] px-2 py-0.5 text-[11px] font-medium text-[#0e7490]"
                        >
                          automático
                        </span>
                      )}
                    </div>
                    <OpportunityActions
                      id={opportunity.id}
                      status={opportunity.status}
                      outcome={opportunity.outcome}
                      closingHasPassed={closingHasPassed}
                      demotePrimaryCta={demotePrimaryCta}
                    />
                    </div>
                    {openingAlert && (
                      <p
                        className={cn(
                          'mt-3 flex items-start gap-1.5 rounded-md px-3 py-2 text-sm',
                          openingAlert.kind === 'not-in-acta'
                            ? 'bg-amber-50 text-amber-800'
                            : 'bg-[#f0f9ff] text-[#0c1e3c]'
                        )}
                      >
                        <i
                          className={cn(
                            'ti mt-0.5',
                            openingAlert.kind === 'not-in-acta' ? 'ti-alert-triangle' : 'ti-file-check'
                          )}
                          aria-hidden
                        />
                        <span>
                          {openingAlert.text}
                          {openingAlert.kind === 'no-rut' && (
                            <>
                              {' '}
                              <Link href={openingAlert.href} className="font-medium text-[#0e7490] hover:underline">
                                Ir al perfil →
                              </Link>
                            </>
                          )}
                        </span>
                      </p>
                    )}
                  </div>
                </CardBody>
              </Card>

              <KeyDataCard facts={keyData} />

              <AperturaCard view={followUp} />
              <ResultadoCard view={followUp} />

              {/* Tender items */}
              {items.length > 0 && (
                <Card>
                  <div className="border-b border-[#e0f2fe] px-5 py-4">
                    <h3 className="font-semibold text-[#0c1e3c]">Ítems del llamado ({items.length})</h3>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead className="bg-[#f0f9ff]">
                        <tr className="text-left text-xs uppercase text-[#6b7280]">
                          <th className="px-4 py-2">Ítem #</th>
                          <th className="px-4 py-2">Nombre</th>
                          <th className="px-4 py-2">Cód. Artículo</th>
                          <th className="px-4 py-2">Cantidad</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#e0f2fe]">
                        {items.map((item, i) => {
                          const currency = item.currency && item.currency !== 'UYU' ? `Moneda: ${item.currency}` : ''
                          return (
                            <tr key={`${item.itemNumber}-${i}`}>
                              <td className="px-4 py-2 align-top text-[#6b7280]">{item.itemNumber}</td>
                              <td className="px-4 py-2 text-[#0c1e3c]">
                                {item.name}
                                <ItemConditionsText characteristics={item.characteristics} className="mt-0.5" />
                                {currency && <div className="mt-0.5 text-xs text-[#94a3b8]">{currency}</div>}
                              </td>
                              <td className="px-4 py-2 align-top text-[#6b7280]">{item.articleCode ?? '—'}</td>
                              <td className="px-4 py-2 align-top text-[#6b7280]">
                                {formatItemQuantity(item.quantity) ?? '—'}
                              </td>
                            </tr>
                          )
                        })}
                      </tbody>
                    </table>
                  </div>
                </Card>
              )}

              <ConditionsPanel
                opportunityId={opportunity.id}
                state={
                  tenderConditions
                    ? {
                        status: tenderConditions.status,
                        conditions: tenderConditions.conditions,
                      }
                    : null
                }
                legacy={parseConditions(opportunity.conditionsAnalysis)}
                arceOpening={arceOpening ? wallIsoOf(arceOpening) : null}
              />

              {/* Visual timeline while the opportunity is being worked (its dates are in Datos clave). */}
              {showTimeline && (
                <Card>
                  <CardBody>
                    <h3 className="mb-4 font-semibold text-[#0c1e3c]">Línea de tiempo</h3>
                    {opportunity.enrichedAt ? (
                      <LicitacionTimeline
                        publicationDate={opportunity.publicationDate}
                        clarificationsDate={opportunity.clarificationsDate}
                        prorrogasDate={opportunity.prorrogasDate}
                        closingDate={opportunity.closingDate}
                        openingDate={opportunity.openingDate}
                      />
                    ) : (
                      <div className="flex flex-wrap items-center gap-3">
                        <p className="text-sm text-[#6b7280]">Datos del llamado no disponibles aún.</p>
                        <EnrichButton opportunityId={opportunity.id} />
                      </div>
                    )}
                  </CardBody>
                </Card>
              )}


              <Card>
                <CardBody className="space-y-4">
                  <div className="flex items-center justify-between">
                    <div>
                      <div className="text-xs font-semibold uppercase tracking-wide text-[#6b7280]">
                        Puntaje IA
                      </div>
                      <div className="mt-1 flex items-baseline gap-2">
                        <span
                          className={`rounded-lg px-3 py-1 text-3xl font-bold ${scoreColorClass(opportunity.score)}`}
                        >
                          {opportunity.score}
                        </span>
                        <span className="text-sm text-[#6b7280]">/ 10</span>
                      </div>
                    </div>
                    <CategoryBadge category={opportunity.category} />
                  </div>

                  <div className="h-2 w-full overflow-hidden rounded-full bg-[#e0f2fe]">
                    <div className="h-full rounded-full bg-[#06b6d4]" style={{ width: scoreWidth }} />
                  </div>

                  {opportunity.summary && (
                    <div>
                      <div className="text-xs font-semibold uppercase tracking-wide text-[#6b7280]">
                        Resumen IA
                      </div>
                      <AiMarkdown className="mt-1">{truncateSummary(opportunity.summary)}</AiMarkdown>
                    </div>
                  )}

                  {opportunity.recommendedPlay && (
                    <div className="rounded-lg border border-blue-100 bg-blue-50 p-4">
                      <div className="flex items-center gap-1.5 text-sm font-semibold text-[#0c1e3c]">
                        <i className="ti ti-bulb" aria-hidden />
                        Jugada recomendada
                      </div>
                      <AiMarkdown className="mt-1">{opportunity.recommendedPlay}</AiMarkdown>
                    </div>
                  )}
                </CardBody>
              </Card>

              {opportunity.description && (
                <Card>
                  <CardBody>
                    <details>
                      <summary className="cursor-pointer text-sm font-semibold text-[#0c1e3c]">
                        Descripción original
                      </summary>
                      <p className="mt-3 whitespace-pre-wrap text-sm text-[#374151]">
                        {opportunity.description}
                      </p>
                    </details>
                  </CardBody>
                </Card>
              )}

              <Card>
                <CardBody className="space-y-2 text-sm text-[#6b7280]">
                  <div>
                    <span className="font-medium text-[#0c1e3c]">Detectada:</span>{' '}
                    {formatDateTime(opportunity.detectedAt)}
                  </div>
                  <div className="break-all">
                    <span className="font-medium text-[#0c1e3c]">Run ID:</span> {opportunity.runId}
                  </div>
                </CardBody>
              </Card>
            </div>
          </div>
        )}

        {tab === 'mercado' && (
          <MarketPanel
            opportunityId={opportunity.id}
            status={opportunity.status}
            itemAnalysis={itemAnalysis}
            previousAnalysis={previousAnalysis}
            analysis={marketAnalysis}
            launchBlock={marketBlock}
            quotes={quoteLines}
            offerStats={offerReport ? offerStats : undefined}
          />
        )}

        {tab === 'chat' && (
          <div className="space-y-6">
            <PliegoChat
              opportunityId={opportunity.id}
              initialMessages={chatMessages}
              hasPliego={Boolean(opportunity.pliegoUrl)}
              pliegoUrl={opportunity.pliegoUrl}
              // Only once an extraction was tried (the chat extracts on each message
              // while there is no text): a legacy .doc may still be readable.
              pliegoUnreadable={
                !opportunity.pliegoText && chatMessages.length > 0 && isLegacyWordUrl(opportunity.pliegoUrl)
              }
              hasArticleCodes={items.some((item) => Boolean(item.articleCode))}
            />
          </div>
        )}

        {tab === 'propuesta' && (
          <div className="space-y-6">
            {showOfferResult && (
              <OfferResultCard
                view={{ ...followUp, results: pricedResults }}
                quotedItems={quoteLines.filter((l) => l.unitPrice !== null).map((l) => l.itemNumber)}
                openingPositions={offerReport ? openingPositions : undefined}
                reportPrices={reportPrices}
              />
            )}
            {showOfferReport && (
              <OfferReportSection
                opportunityId={opportunity.id}
                tenderId={arceTenderId(opportunity)}
                report={offerReport}
                items={offerSummaries}
                winners={winners}
                fillableItems={fillableItems}
                readOnlyTooltip={marketBlock ? QUOTE_READ_ONLY_TOOLTIP[marketBlock] : null}
              />
            )}
            {sections.checklist && (
              <ComplianceChecklist
                opportunityId={opportunity.id}
                conditionsStatus={tenderConditions?.status ?? null}
                conditions={tenderConditions?.conditions ?? null}
                arceOpening={arceOpening ? wallIsoOf(arceOpening) : null}
                checks={requirementChecks}
                readOnlyTooltip={marketBlock ? QUOTE_READ_ONLY_TOOLTIP[marketBlock] : null}
              />
            )}
            <div id="mi-cotizacion" className="scroll-mt-24" />
            <QuoteSection
              // Remounted (fresh prices) after "Completar Mi cotización" from the offers report.
              key={firstValue(searchParams.cotizacion) ?? 'quote'}
              opportunityId={opportunity.id}
              items={items}
              lines={quoteLines}
              references={quoteReferences}
              readOnlyTooltip={marketBlock ? QUOTE_READ_ONLY_TOOLTIP[marketBlock] : null}
              quoting={readyConditions?.quoting ?? null}
              quotingMissing={readyConditions?.quotingMissing === true}
            />
            <div id="propuesta-texto" className="scroll-mt-24" />
            {sections.proposal === 'saved' && savedProposal && <SavedProposal text={savedProposal} />}
            {sections.proposal === 'editor' && (
              <ProposalGenerator
                opportunityId={opportunity.id}
                opportunity={{ title: opportunity.title, organismo: opportunity.organismo ?? '' }}
                branding={proposalBranding}
                savedProposal={savedProposal}
                initialMessages={proposalChatMessages}
                quoteLines={quoteLines.map(({ note: _note, ...line }) => line)}
                quoteChangedAfterText={quoteChangedAfterText(proposalRow, quoteLines)}
                items={items}
                vatIncluded={quoteValidation.vatIncluded}
                reviewBase={proposalReviewBase}
              />
            )}
          </div>
        )}
      </div>
    </CanManageProvider>
  )
}
