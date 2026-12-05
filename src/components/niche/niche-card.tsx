import Link from 'next/link'
import type { Niche } from '@prisma/client'
import {
  NicheCategoryBadge,
  FailureTypeTag,
  RecallTag,
  labelBuiltFromObject,
} from '@/components/niche/niche-badges'
import { NicheStatusActions } from '@/components/niche/niche-status-actions'
import { CompanyBadge } from '@/components/company/company-badge'
import { nicheScoreAccent } from '@/lib/niche-score'
import { formatRelativeTime } from '@/lib/format'
import { toDisplayCase } from '@/lib/text/display-case'

const RECALL_WINDOW_DAYS = 60

function daysAgo(date: Date): number {
  return Math.floor((Date.now() - date.getTime()) / (1000 * 60 * 60 * 24))
}

/**
 * Compact niche card: one header line (tags + title + score), one meta line
 * (failures + failure-type chips), an optional neutral "Faltaría" note, and a
 * footer (Ver detalle + status controls). Roughly 40% shorter than the old block.
 */
export function NicheCard({
  niche,
  score,
  companyName,
}: {
  niche: Niche
  score: number
  /** "Todas mis empresas": the owning company, shown as a badge. */
  companyName?: string
}) {
  const showRecall = niche.failureCount === 1 && daysAgo(niche.lastFailureAt) < RECALL_WINDOW_DAYS
  const showMissing = niche.category === 'ADYACENTE' && Boolean(niche.missingCapability)
  // Display-only sentence-case for ALL-CAPS ARCE titles (stored value untouched).
  const title = toDisplayCase(niche.label)
  // The label often already embeds the object description; use it only as a tooltip.
  const titleTooltip =
    !labelBuiltFromObject(niche) && niche.objectDescription ? niche.objectDescription : title

  return (
    <div
      className="rounded-xl border border-l-4 border-[#e0f2fe] bg-white px-4 py-3 shadow-sm"
      style={{ borderLeftColor: nicheScoreAccent(score) }}
    >
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2">
          {companyName && <CompanyBadge name={companyName} />}
          <NicheCategoryBadge category={niche.category} />
          {showRecall && <RecallTag />}
          <h2 className="min-w-0 truncate font-semibold text-[#0c1e3c]" title={titleTooltip}>
            {title}
          </h2>
        </div>
        <span className="shrink-0 text-sm font-semibold text-[#0c1e3c]">Puntaje {score}/10</span>
      </div>

      <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-[#6b7280]">
        <span>
          {niche.failureCount} llamado{niche.failureCount === 1 ? '' : 's'} fallido
          {niche.failureCount === 1 ? '' : 's'} · último {formatRelativeTime(niche.lastFailureAt)}
        </span>
        <FailureTypeTag type="DESIERTA" count={niche.desiertaCount} />
        <FailureTypeTag type="OFERTAS_RECHAZADAS" count={niche.rechazadaCount} />
      </div>

      {showMissing && (
        <div
          className="mt-2 flex items-start gap-1.5 rounded-md border-l-2 border-[#cbd5e1] bg-[#f8fafc] px-2.5 py-1.5 text-xs text-[#64748b]"
          title={`Faltaría: ${niche.missingCapability}`}
        >
          <i className="ti ti-info-circle mt-0.5 shrink-0" aria-hidden />
          <span className="line-clamp-2">
            <span className="font-medium">Faltaría:</span> {niche.missingCapability}
          </span>
        </div>
      )}

      <div className="mt-2.5 flex items-center justify-between">
        <Link
          href={`/nichos/${niche.id}`}
          className="text-[13px] font-medium text-[#06b6d4] hover:underline"
        >
          Ver detalle →
        </Link>
        <div className="flex items-center gap-2 text-xs text-[#6b7280]">
          Estado
          <NicheStatusActions id={niche.id} status={niche.status} />
        </div>
      </div>
    </div>
  )
}
