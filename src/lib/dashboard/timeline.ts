// Urgency bucketing for the dashboard "Línea de tiempo de cierres". Colour is a
// function of business days to close ONLY (no "relevante"/"nueva"), matching the
// "Atención requerida" wording ("días hábiles").

export type TimelineUrgency = 'critical' | 'urgent' | 'normal'

/**
 * Crítico: closes within 1 business day. Urgente: 2–3 business days. Normal: more
 * than 3 business days (or unknown, treated as not urgent).
 */
export function timelineUrgency(businessDays: number): TimelineUrgency {
  if (businessDays <= 1) return 'critical'
  if (businessDays <= 3) return 'urgent'
  return 'normal'
}

export const TIMELINE_TONE_COLOR: Record<TimelineUrgency, string> = {
  critical: '#ef4444', // red
  urgent: '#f59e0b', // orange
  normal: '#06b6d4', // blue
}

export const TIMELINE_LEGEND: { tone: TimelineUrgency; label: string }[] = [
  { tone: 'critical', label: 'Crítico (≤1 día hábil)' },
  { tone: 'urgent', label: 'Urgente (2–3 días hábiles)' },
  { tone: 'normal', label: 'Normal (>3 días hábiles)' },
]
