import { OpportunityStatus, OpportunityOutcome } from '@prisma/client'
import {
  STATUS_STEPS,
  STATUS_META,
  OUTCOME_META,
  statusLabel,
} from '@/lib/opportunities/opportunity-status'

// Compact progress stepper for the ficha, driven by the EFFECTIVE status:
// Nueva → Procesando → Pendiente respuesta → Ofertada → Cerrada. DESESTIMADA is not
// a step — it renders as a separate muted tag (with the dismiss reason).

interface OpportunityStepperProps {
  effectiveStatus: OpportunityStatus
  outcome: OpportunityOutcome | null
  dismissReason?: string | null
}

export function OpportunityStepper({ effectiveStatus, outcome, dismissReason }: OpportunityStepperProps) {
  if (effectiveStatus === OpportunityStatus.DESESTIMADA) {
    return (
      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[#e2e8f0] bg-[#f8fafc] px-4 py-3">
        <span className="inline-flex items-center rounded-full bg-[#f1f5f9] px-2.5 py-0.5 text-[11px] font-medium text-[#94a3b8]">
          Desestimada
        </span>
        {dismissReason && <span className="text-sm text-[#64748b]">{dismissReason}</span>}
      </div>
    )
  }

  const currentIndex = STATUS_STEPS.indexOf(effectiveStatus)

  return (
    <ol className="flex flex-wrap items-center gap-x-1 gap-y-2 rounded-xl border border-[#e0f2fe] bg-white px-4 py-3">
      {STATUS_STEPS.map((step, index) => {
        const isCurrent = index === currentIndex
        const isDone = index < currentIndex
        const isCerrada = step === OpportunityStatus.CERRADA
        // "Cerrada" shows the outcome when the ficha is closed with a result.
        const label =
          isCerrada && isCurrent && outcome
            ? `${STATUS_META.CERRADA.label} · ${OUTCOME_META[outcome].label}`
            : statusLabel(step)
        return (
          <li key={step} className="flex items-center gap-1">
            <span
              className={[
                'inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-medium',
                isCurrent
                  ? 'bg-[#0c1e3c] text-white'
                  : isDone
                    ? 'bg-[#e0f2fe] text-[#0e7490]'
                    : 'bg-[#f1f5f9] text-[#94a3b8]',
              ].join(' ')}
            >
              {label}
            </span>
            {index < STATUS_STEPS.length - 1 && (
              <span aria-hidden className={isDone ? 'text-[#06b6d4]' : 'text-[#cbd5e1]'}>
                ›
              </span>
            )}
          </li>
        )
      })}
    </ol>
  )
}
