import Link from 'next/link'
import { ItemConditionsText } from '@/components/opportunity/item-conditions'
import { loadOpportunityItems } from '@/lib/opportunities/load-items'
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
import { buildChecklist } from '@/lib/compliance/checklist'
import { loadQuoteLines } from '@/lib/quote/load'
import { quoteChangedAfterText } from '@/lib/proposal/stale'
import { FRAMEWORK_NOTICE, isFrameworkAgreement } from '@/lib/opportunities/framework'
import { quoteReferenceOf, type QuoteReference } from '@/lib/quote/quote'
import { scopedWhere } from '@/lib/authz/guards'
import { opportunityOwner } from '@/lib/authz/records'
import { NoAccess } from '@/components/ui/no-access'
import { CanManageProvider } from '@/components/company/read-only-context'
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
import { getBusinessDaysUntilClosing, urgencyLevel, URGENCY_META } from '@/lib/urgency-utils'
import { isClosingInPast, formatClosingDateTime, formatWallDate } from '@/lib/dates'
import {
  fichaOpenState,
  receptionSuffix,
  fichaClosedBannerText,
  shouldDemotePrimaryCta,
} from '@/lib/opportunities/ficha-closing'
import { formatDateTime } from '@/lib/format'
import { opportunityObjeto, opportunitySubtitle } from '@/lib/opportunities/opportunity-labels'
import { closingCellLabel, CLOSING_TONE_CLASS } from '@/lib/opportunities/closing-cell'
import { cn } from '@/lib/cn'
import { parseConditions } from '@/lib/conditions'
import { loadTenderConditions } from '@/lib/tender-conditions/load'
import { wallIsoOf } from '@/lib/tender-conditions/requirements'
import { prioritizeConditionsOnOpen } from '@/lib/tender-conditions/queue'
import type { ProposalBranding } from '@/lib/export/proposal-docx'
import { formatItemQuantity } from '@/lib/scraper/arce-parser'
import type {
  AdjudicationRecord,
  CompetitorProfile,
  PriceIntelligence,
} from '@/lib/scraper/market-intelligence'
import { AiMarkdown } from '@/components/ui/ai-markdown'

type SearchParams = { [key: string]: string | string[] | undefined }

function firstValue(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value
}

function MetaItem({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <div className="text-xs font-semibold uppercase tracking-wide text-[#6b7280]">{label}</div>
      <div className="mt-0.5 text-sm text-[#0c1e3c]">{value}</div>
    </div>
  )
}

function DateRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-4 py-1 text-sm">
      <span className="text-[#6b7280]">{label}</span>
      <span className="text-[#0c1e3c]">{value}</span>
    </div>
  )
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

  const opportunity = await prisma.opportunity.findFirst({
    where: scopedWhere(scope, { id: params.id }),
  })
  if (!opportunity) notFound()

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
  const businessDays = opportunity.closingDate
    ? getBusinessDaysUntilClosing(opportunity.closingDate)
    : null
  // Open/closed badge and urgency derive from the closing date (not the stored
  // stage-gate reason, which stays "open signal" after the tender closes).
  // A CERRADA status (resolved in ARCE, or no date and old) is closed even
  // without a closing date — never "Llamado abierto".
  const rawOpenState = fichaOpenState(opportunity.stageGatePassed, opportunity.closingDate)
  const openState = opportunity.status === 'CERRADA' && rawOpenState === 'abierto' ? 'cerrado' : rawOpenState
  // Single app-wide urgency scale; null when there is no date or it already closed.
  const urgency = terminal ? null : urgencyLevel(opportunity.closingDate, now)
  const receptionDaysSuffix = receptionSuffix(opportunity.closingDate, businessDays, now, terminal)
  // "Cerró el <fecha>" only when that date is actually past (a call closed by
  // hand before its deadline must not read "cerró el" a future date).
  const closedBanner = fichaClosedBannerText(
    openState,
    opportunity.closingDate && closingHasPassed ? formatClosingDateTime(opportunity.closingDate) : null
  )
  const demotePrimaryCta = shouldDemotePrimaryCta(openState)
  const hasContact =
    opportunity.contactEmail || opportunity.contactPhone || opportunity.contactName || opportunity.pliegoUrl

  // "Mi cotización" against the pliego (READY conditions, trusted values only).
  const readyConditions = tenderConditions?.status === 'READY' ? tenderConditions.conditions : null
  const quoteValidation = validateQuoteAgainstConditions(readyConditions?.quoting ?? null, quoteLines, items)
  // IN_PROPOSAL requirements the current text covers (the generator's excerpts, re-verified).
  const proposalCoverage = readyConditions ? coveredKeys(readyConditions.requirements, requirementChecks, savedProposal) : null
  // Before exporting: quote errors and excluyentes still pending.
  const exportWarnings = [
    ...quoteValidation.issues.filter((i) => i.level === 'error').map((i) => i.message),
    ...(readyConditions && tab === 'propuesta'
      ? buildChecklist({
          conditions: readyConditions,
          arceOpening: arceOpening ? wallIsoOf(arceOpening) : null,
          checks: new Map(requirementChecks.map((c) => [c.requirementKey, { status: c.status, note: c.note }])),
          coverage: proposalCoverage ? { covered: new Set(proposalCoverage) } : null,
          proposalText: savedProposal,
        }).blockingExclusionary.map((r) =>
          r.handling === 'EXTERNAL' ? `Excluyente sin marcar: ${r.title}` : `Excluyente que la propuesta no cubre: ${r.title}`
        )
      : []),
  ]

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
            <OpportunityStepper
              effectiveStatus={effective}
              outcome={opportunity.outcome}
              dismissReason={opportunity.dismissReason}
            />
            <OpportunityActions
              id={opportunity.id}
              status={opportunity.status}
              closingHasPassed={closingHasPassed}
              demotePrimaryCta={demotePrimaryCta}
            />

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
                    <p className="mt-1 text-sm text-[#6b7280]">
                      {opportunitySubtitle(opportunity)}
                    </p>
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
                            Cierra: {closingCell.primary} · {closingCell.secondary}
                          </p>
                        )
                      ) : (
                        <p className="mt-2 text-sm font-medium text-[#64748b]">
                          Cerró {formatClosingDateTime(opportunity.closingDate)}
                        </p>
                      ))}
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

                  <div className="grid grid-cols-2 gap-4 border-t border-[#e0f2fe] pt-4">
                    <MetaItem
                      label="Fecha de publicación"
                      value={formatWallDate(opportunity.publicationDate)}
                    />
                    <MetaItem label="Fuente" value={opportunity.sourceType} />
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
                  </div>
                </CardBody>
              </Card>

              {/* Key dates — visual timeline while the opportunity is being worked,
                  compact list otherwise. */}
              {showTimeline ? (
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
                        <p className="text-sm text-[#6b7280]">
                          Datos del llamado no disponibles aún.
                        </p>
                        <EnrichButton opportunityId={opportunity.id} />
                      </div>
                    )}
                  </CardBody>
                </Card>
              ) : (
                opportunity.enrichedAt && (
                  <Card>
                    <CardBody>
                      <div className="mb-3 flex items-center justify-between">
                        <h3 className="font-semibold text-[#0c1e3c]">Fechas clave</h3>
                        {urgency && (
                          <span
                            className="inline-flex items-center gap-1.5 rounded-full bg-[#f1f5f9] px-2.5 py-0.5 text-xs font-medium"
                            style={{ color: URGENCY_META[urgency].color }}
                          >
                            <span
                              className="inline-block h-1.5 w-1.5 rounded-full"
                              style={{ backgroundColor: URGENCY_META[urgency].color }}
                              aria-hidden
                            />
                            {URGENCY_META[urgency].label}
                          </span>
                        )}
                      </div>
                      <DateRow
                        label="Recepción de ofertas"
                        value={
                          opportunity.closingDate
                            ? `${formatClosingDateTime(opportunity.closingDate)}${
                                receptionDaysSuffix ? ` · ${receptionDaysSuffix}` : ''
                              }`
                            : UNKNOWN_CLOSING_LABEL
                        }
                      />
                      <DateRow label="Acto de apertura" value={formatClosingDateTime(opportunity.openingDate)} />
                      <DateRow label="Prórrogas hasta" value={formatClosingDateTime(opportunity.prorrogasDate)} />
                      <DateRow
                        label="Aclaraciones hasta"
                        value={formatClosingDateTime(opportunity.clarificationsDate)}
                      />
                      {opportunity.isElectronic !== null && (
                        <DateRow
                          label="Apertura electrónica"
                          value={opportunity.isElectronic ? 'Sí' : 'No'}
                        />
                      )}
                    </CardBody>
                  </Card>
                )
              )}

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

              {/* Contact */}
              {hasContact && (
                <Card>
                  <CardBody className="space-y-1">
                    <h3 className="mb-2 font-semibold text-[#0c1e3c]">Contacto</h3>
                    {opportunity.contactName && (
                      <DateRow label="Nombre" value={opportunity.contactName} />
                    )}
                    {opportunity.contactEmail && (
                      <DateRow label="Email" value={opportunity.contactEmail} />
                    )}
                    {opportunity.contactPhone && (
                      <DateRow label="Teléfono" value={opportunity.contactPhone} />
                    )}
                    {opportunity.pliegoUrl && (
                      <a
                        href={opportunity.pliegoUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="mt-2 inline-flex items-center gap-1 text-sm text-[#0e7490] hover:underline"
                      >
                        <i className="ti ti-file-text" aria-hidden />
                        Descargar pliego (PDF)
                      </a>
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
                      <AiMarkdown className="mt-1">{opportunity.summary}</AiMarkdown>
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

              <Card>
                <CardBody className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-sm font-semibold text-[#0c1e3c]">Condiciones para presentarse</span>
                  <a href={`/oportunidades/${opportunity.id}?tab=chat`} className="text-sm text-[#0891b2] hover:underline">
                    Ver en Consultar pliego
                  </a>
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
          />
        )}

        {tab === 'chat' && (
          <div className="space-y-6">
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
            <ComplianceChecklist
              opportunityId={opportunity.id}
              conditionsStatus={tenderConditions?.status ?? null}
              conditions={tenderConditions?.conditions ?? null}
              arceOpening={arceOpening ? wallIsoOf(arceOpening) : null}
              checks={requirementChecks}
              coveredKeys={proposalCoverage}
              onRegenerateHref="#propuesta-texto"
              proposalText={savedProposal}
              quoteIssues={quoteValidation.issues}
              readOnlyTooltip={marketBlock ? QUOTE_READ_ONLY_TOOLTIP[marketBlock] : null}
            />
            <QuoteSection
              opportunityId={opportunity.id}
              items={items}
              lines={quoteLines}
              references={quoteReferences}
              readOnlyTooltip={marketBlock ? QUOTE_READ_ONLY_TOOLTIP[marketBlock] : null}
              quoting={readyConditions?.quoting ?? null}
            />
            <div id="propuesta-texto" className="scroll-mt-24" />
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
              exportWarnings={exportWarnings}
            />
          </div>
        )}
      </div>
    </CanManageProvider>
  )
}
