import { OpportunityStatus, OpportunityOutcome } from '@prisma/client'

// Single source of truth for opportunity status + outcome presentation and the
// allowed transitions. Import from here instead of defining ad-hoc label/colour
// maps elsewhere.

export interface StatusMeta {
  /** Spanish label shown to the user. */
  label: string
  /** One-line help/tooltip. */
  short: string
  /** Badge tailwind classes (brand palette). */
  badgeClass: string
  /** Position in the progress stepper; -1 for statuses that are not a step. */
  step: number
}

export const STATUS_META: Record<OpportunityStatus, StatusMeta> = {
  NUEVA: {
    label: 'Nueva',
    short: 'Detectada, todavía sin revisar.',
    // Soft-filled, no border: a badge must read as a label, not as an (outlined) button.
    badgeClass: 'bg-[#e0f2fe] text-[#0e7490]',
    step: 0,
  },
  PROCESANDO: {
    label: 'Procesando',
    short: 'La estás trabajando.',
    badgeClass: 'bg-[#fef9c3] text-[#854d0e]',
    step: 1,
  },
  PENDIENTE_RESPUESTA: {
    label: 'Pendiente respuesta',
    short: 'Esperás una respuesta o aclaración del organismo antes de ofertar.',
    badgeClass: 'bg-[#ede9fe] text-[#5b21b6]',
    step: 2,
  },
  OFERTADA: {
    label: 'Ofertada',
    short: 'Presentaste oferta; esperás el resultado.',
    badgeClass: 'bg-[#dbeafe] text-[#1e40af]',
    step: 3,
  },
  CERRADA: {
    label: 'Cerrada',
    short: 'El llamado cerró.',
    badgeClass: 'bg-[#f1f5f9] text-[#64748b]',
    step: 4,
  },
  DESESTIMADA: {
    label: 'Desestimada',
    short: 'Decidiste no avanzar.',
    badgeClass: 'bg-[#f1f5f9] text-[#94a3b8]',
    step: -1,
  },
}

/** Ordered steps for the ficha progress stepper (DESESTIMADA is not a step). */
export const STATUS_STEPS: OpportunityStatus[] = [
  OpportunityStatus.NUEVA,
  OpportunityStatus.PROCESANDO,
  OpportunityStatus.PENDIENTE_RESPUESTA,
  OpportunityStatus.OFERTADA,
  OpportunityStatus.CERRADA,
]

export const OUTCOME_META: Record<OpportunityOutcome, { label: string; badgeClass: string }> = {
  GANADA: { label: 'Ganada', badgeClass: 'bg-[#d1fae5] text-[#065f46]' },
  PERDIDA: { label: 'Perdida', badgeClass: 'bg-[#fee2e2] text-[#991b1b]' },
  DESIERTA: { label: 'Desierta', badgeClass: 'bg-[#f1f5f9] text-[#64748b]' },
}

export function statusLabel(status: OpportunityStatus): string {
  return STATUS_META[status].label
}

export function outcomeLabel(outcome: OpportunityOutcome): string {
  return OUTCOME_META[outcome].label
}

/** "Cerrada · Ganada" when an outcome is set, else "Cerrada". */
export function closedLabel(outcome: OpportunityOutcome | null): string {
  return outcome ? `${STATUS_META.CERRADA.label} · ${outcomeLabel(outcome)}` : STATUS_META.CERRADA.label
}

// Allowed status transitions, validated server-side (on the STORED status).
const ALLOWED_TRANSITIONS: Record<OpportunityStatus, OpportunityStatus[]> = {
  NUEVA: [OpportunityStatus.PROCESANDO, OpportunityStatus.OFERTADA, OpportunityStatus.DESESTIMADA],
  PROCESANDO: [
    OpportunityStatus.PENDIENTE_RESPUESTA,
    OpportunityStatus.OFERTADA,
    OpportunityStatus.DESESTIMADA,
  ],
  PENDIENTE_RESPUESTA: [
    OpportunityStatus.PROCESANDO,
    OpportunityStatus.OFERTADA,
    OpportunityStatus.DESESTIMADA,
  ],
  OFERTADA: [OpportunityStatus.CERRADA, OpportunityStatus.PROCESANDO],
  CERRADA: [OpportunityStatus.OFERTADA],
  DESESTIMADA: [OpportunityStatus.NUEVA],
}

/** Whether a transition from `from` to `to` is allowed. */
export function canTransition(from: OpportunityStatus, to: OpportunityStatus): boolean {
  return ALLOWED_TRANSITIONS[from].includes(to)
}

/**
 * Terminal opportunity: closed, discarded, or with a registered outcome. Such an
 * opportunity never shows a closing countdown or urgency, even when its closing
 * date is still in the future (e.g. closed by hand before the deadline).
 */
export function isTerminalOpportunity(opp: {
  status: OpportunityStatus
  outcome?: OpportunityOutcome | null
}): boolean {
  return (
    opp.status === OpportunityStatus.CERRADA ||
    opp.status === OpportunityStatus.DESESTIMADA ||
    opp.outcome != null
  )
}
