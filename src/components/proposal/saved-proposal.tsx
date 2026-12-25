import { Card, CardBody } from '@/components/ui/card'

/**
 * MKT3c: the proposal saved for a call that already closed, read-only and
 * folded ("Ver propuesta guardada"): the editor and its assistant are gone.
 */
export function SavedProposal({ text }: { text: string }) {
  return (
    <Card>
      <CardBody>
        <details>
          <summary className="cursor-pointer font-semibold text-[#0c1e3c]">
            <i className="ti ti-file-text mr-1.5 text-[#06b6d4]" aria-hidden />
            Ver propuesta guardada
          </summary>
          <p className="mt-2 text-xs text-[#64748b]">El llamado ya cerró: la propuesta queda en solo lectura.</p>
          <div className="mt-3 whitespace-pre-wrap rounded-lg border border-[#e0f2fe] bg-[#f8fafc] px-4 py-3 text-sm leading-relaxed text-[#0c1e3c]">
            {text}
          </div>
        </details>
      </CardBody>
    </Card>
  )
}
