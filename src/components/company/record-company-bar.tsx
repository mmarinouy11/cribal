import Link from 'next/link'
import { CompanyBadge } from '@/components/company/company-badge'
import { SyncActiveCompany } from '@/components/company/sync-active-company'

/**
 * Top of a ficha for multi-company users (M6): the owning company's badge,
 * "También en" links to the same tender in the caller's other companies, and
 * the silent switch of the active company when needed.
 */
export function RecordCompanyBar({
  companyName,
  switchTo,
  alsoIn = [],
  hrefFor,
}: {
  companyName: string | null
  switchTo: string | null
  alsoIn?: { id: string; companyName: string }[]
  /** Detail URL of a sibling record. */
  hrefFor?: (id: string) => string
}) {
  if (!companyName && !switchTo && alsoIn.length === 0) return null
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs text-[#64748b]">
      {switchTo && <SyncActiveCompany companyId={switchTo} />}
      {companyName && (
        <span className="inline-flex items-center gap-1.5">
          Empresa <CompanyBadge name={companyName} />
        </span>
      )}
      {alsoIn.length > 0 && hrefFor && (
        <span className="inline-flex flex-wrap items-center gap-1.5">
          · También en:
          {alsoIn.map((o, i) => (
            <span key={o.id}>
              <Link href={hrefFor(o.id)} className="font-medium text-[#0e7490] hover:underline">
                {o.companyName}
              </Link>
              {i < alsoIn.length - 1 ? ',' : ''}
            </span>
          ))}
        </span>
      )}
    </div>
  )
}
