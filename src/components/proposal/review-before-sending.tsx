import { reviewCount, type ProposalReview } from '@/lib/compliance/checklist'

// "Revisión antes de enviar": under the proposal text and in the "Antes de
// exportar" dialog — the same three lists in both places.

function List({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div>
      <p className="text-xs font-semibold uppercase tracking-wide text-[#92400e]">{title}</p>
      <ul className="mt-0.5 list-disc space-y-0.5 pl-5 text-sm">{children}</ul>
    </div>
  )
}

export function ReviewBeforeSending({
  review,
  opportunityId,
  onRegenerate,
  regenerating = false,
}: {
  review: ProposalReview
  opportunityId: string
  /** Ask for a new proposal (shown with "El texto no menciona"); absent in read-only and in the dialog. */
  onRegenerate?: () => void
  regenerating?: boolean
}) {
  const requirementHref = (key: string) => `/oportunidades/${opportunityId}?tab=detalle#req-${key}`
  if (reviewCount(review) === 0) {
    return (
      <p role="status" className="flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
        <i className="ti ti-circle-check" aria-hidden />
        Listo para exportar
      </p>
    )
  }
  const toComplete = review.markers.length + review.dataRequests.length
  return (
    <div role="status" className="space-y-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-[#92400e]">
      {toComplete > 0 && (
        <List title={`Datos para completar (${toComplete})`}>
          {review.markers.map((label) => (
            <li key={`m-${label}`}>{label}</li>
          ))}
          {review.markers.length > 0 && (
            <li className="list-none text-xs">Reemplazá cada [COMPLETAR: …] en el texto; en el Word quedan resaltados.</li>
          )}
          {review.dataRequests.map((r) => (
            <li key={`d-${r.key}`}>
              El pliego pide: {r.title}{' '}
              <a href="/perfil" className="text-xs underline">
                cargarlo en Mi empresa
              </a>
            </li>
          ))}
        </List>
      )}
      {review.notMentioned.length > 0 && (
        <List title={`El texto no menciona (${review.notMentioned.length})`}>
          {review.notMentioned.map((r) => (
            <li key={r.key}>
              {r.title}{' '}
              <a href={requirementHref(r.key)} className="text-xs underline">
                Ver requisito
              </a>
            </li>
          ))}
          {onRegenerate && (
            <li className="list-none">
              <button
                type="button"
                className="text-xs font-medium underline disabled:opacity-60"
                onClick={onRegenerate}
                disabled={regenerating}
              >
                {regenerating ? 'Regenerando…' : 'Regenerar la propuesta'}
              </button>
            </li>
          )}
        </List>
      )}
      {review.exclusionaryPending.length > 0 && (
        <List title={`Excluyentes pendientes (${review.exclusionaryPending.length})`}>
          {review.exclusionaryPending.map((r) => (
            <li key={r.key} className="text-[#991b1b]">
              {r.title}{' '}
              <a href={requirementHref(r.key)} className="text-xs underline">
                Ver requisito
              </a>
            </li>
          ))}
        </List>
      )}
    </div>
  )
}
