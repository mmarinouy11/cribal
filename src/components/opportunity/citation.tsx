import type { Citation } from '@/lib/tender-conditions/schema'

// Citation bits shared by the pliego cards (Datos clave, Condiciones). No
// hooks: usable from server and client components.

export function CitationDetails({ citation, label = 'Ver cita' }: { citation: Citation; label?: string }) {
  return (
    <details className="mt-1 text-xs text-[#64748b]">
      <summary className="cursor-pointer select-none text-[#0891b2] hover:underline">{label}</summary>
      <div className="mt-1 space-y-1 rounded-md border border-[#e2e8f0] bg-[#f8fafc] p-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium text-[#334155]">
            {citation.document}
            {citation.page != null ? ` · pág. ${citation.page}` : ''}
          </span>
          {citation.verified === 'approx' && (
            <span
              className="rounded bg-sky-100 px-1.5 py-0.5 text-[11px] font-medium text-sky-800"
              title="El texto del documento coincide casi literalmente (diferencias de formato o de extracción)."
            >
              Cita aproximada
            </span>
          )}
          {citation.verified === false && (
            <span
              className="rounded bg-amber-100 px-1.5 py-0.5 text-[11px] font-medium text-amber-800"
              title="No encontramos este texto literal en el documento; verificalo en el pliego."
            >
              Sin verificar
            </span>
          )}
        </div>
        <blockquote className="whitespace-pre-wrap border-l-2 border-[#cbd5e1] pl-2 italic">“{citation.quote}”</blockquote>
      </div>
    </details>
  )
}

export function ValueNotInQuote() {
  return (
    <span
      className="rounded bg-amber-100 px-1.5 py-0.5 text-[11px] font-medium text-amber-800"
      title="La cita existe, pero no contiene este dato: no se usa para alertas ni para el checklist."
    >
      Valor no encontrado en la cita
    </span>
  )
}
