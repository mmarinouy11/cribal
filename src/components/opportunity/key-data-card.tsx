import { Card, CardBody } from '@/components/ui/card'
import type { KeyFact } from '@/lib/tender-conditions/view'
import { CitationDetails, ValueBasisBadge, ValueNotInQuote } from './citation'

/**
 * "Datos clave" of Detalle: ARCE's data and the pliego's, each datum once
 * (lib/tender-conditions/view.ts keyDataFacts). Unverified pliego values are
 * struck with their badge; pliego fields still being extracted say so.
 */
export function KeyDataCard({ facts }: { facts: KeyFact[] }) {
  if (facts.length === 0) return null
  return (
    <Card>
      <CardBody>
        <h3 id="datos-clave" className="mb-3 scroll-mt-24 font-semibold text-[#0c1e3c]">
          Datos clave
        </h3>
        <dl className="grid grid-cols-1 gap-x-4 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
          {facts.map((f) => (
            <div key={f.key} className="min-w-0">
              <dt className="text-[11px] font-semibold uppercase tracking-wide text-[#64748b]">{f.label}</dt>
              <dd className="flex flex-wrap items-center gap-1.5 text-sm">
                {f.href ? (
                  <a href={f.href} target="_blank" rel="noopener noreferrer" className="break-words text-[#0e7490] hover:underline">
                    {f.value}
                  </a>
                ) : (
                  <span
                    className={
                      f.pending ? 'italic text-[#94a3b8]' : f.unverified ? 'text-[#94a3b8] line-through' : 'text-[#0c1e3c]'
                    }
                  >
                    {f.value}
                  </span>
                )}
                {f.unverified && <ValueNotInQuote />}
                {f.citation && <ValueBasisBadge citation={f.citation} />}
              </dd>
              {f.note && <p className="text-xs text-[#64748b]">Según ARCE; {f.note}.</p>}
              {f.citation && <CitationDetails citation={f.citation} />}
            </div>
          ))}
        </dl>
      </CardBody>
    </Card>
  )
}
