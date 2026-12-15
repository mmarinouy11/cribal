import type { RunTrigger } from '@prisma/client'
import { PIPELINE_HOUR_MONTEVIDEO } from '@/lib/schedule'

// Presentation helpers for the Ejecuciones screen: a human run "type" and the
// plain-Spanish funnel. Both are pure so they can be unit-tested without a DB.

export type RunType = 'inicial' | 'diaria' | 'manual'

export const RUN_TYPE_LABEL: Record<RunType, string> = {
  inicial: 'Registro inicial',
  diaria: 'Revisión diaria',
  manual: 'Manual',
}

export interface RunTypeInput {
  kind: string
  startedAt: Date
  /** The stored trigger when known; null/absent for runs created before it existed. */
  trigger?: RunTrigger | null
}

const TRIGGER_TO_TYPE: Record<RunTrigger, RunType> = {
  SCHEDULED: 'diaria',
  MANUAL: 'manual',
  ONBOARDING: 'inicial',
}

// Montevideo is UTC-3 year-round (no DST since 2015).
const MONTEVIDEO_OFFSET_HOURS = 3
// How far from the scheduled hour a run may start and still count as the daily
// scheduled run (the pipeline begins ~on the hour; this absorbs small drift).
const SCHEDULED_TOLERANCE_MINUTES = 90

function montevideoWallMinutes(date: Date): { minutes: number; weekday: number } {
  const shifted = new Date(date.getTime() - MONTEVIDEO_OFFSET_HOURS * 60 * 60 * 1000)
  return { minutes: shifted.getUTCHours() * 60 + shifted.getUTCMinutes(), weekday: shifted.getUTCDay() }
}

/**
 * Run type. Uses the stored trigger when present (exact). For older runs with no
 * trigger it falls back to a best-effort guess: the onboarding calibration run
 * (kind "onboarding") is "Registro inicial"; otherwise a weekday run that starts
 * within SCHEDULED_TOLERANCE_MINUTES of the scheduled hour (Montevideo) is
 * "Revisión diaria", anything else "Manual". The heuristic is imperfect — a manual
 * run launched around noon on a weekday is indistinguishable from the scheduled one.
 */
export function deriveRunType(
  run: RunTypeInput,
  scheduledHourMontevideo: number = PIPELINE_HOUR_MONTEVIDEO
): RunType {
  if (run.trigger) return TRIGGER_TO_TYPE[run.trigger]
  if (run.kind === 'onboarding') return 'inicial'
  const { minutes, weekday } = montevideoWallMinutes(run.startedAt)
  const isWeekday = weekday >= 1 && weekday <= 5
  const near = Math.abs(minutes - scheduledHourMontevideo * 60) <= SCHEDULED_TOLERANCE_MINUTES
  return isWeekday && near ? 'diaria' : 'manual'
}

export interface RunFunnelInput {
  feedsChecked: number
  rawItemsFound: number
  itemsAfterDateFilter: number
  itemsAfterKeyword: number
  itemsAfterStageGate: number
  itemsSentToAi: number
  opportunitiesSaved: number
  itemsPromoted: number
  itemsExpired: number
}

export interface FunnelStage {
  key: string
  label: string
  count: number
  /** "keep" = survivors moving forward; "drop" = discarded at this step. */
  tone: 'keep' | 'drop'
}

function nonNeg(value: number): number {
  return value > 0 ? value : 0
}

/**
 * The pipeline funnel in order, labelled in plain Spanish. Deltas between the
 * stored survivor counts give the "descartados" at each step. `duplicates` (the
 * run's rawPublications marked "duplicado") is passed in because it is not a Run
 * column. Not every stage is persisted: "feeds con error" and "emails enviados"
 * have no per-run counter, so they are intentionally omitted.
 */
export function runFunnelStages(
  run: RunFunnelInput,
  extras: { duplicates?: number } = {}
): FunnelStage[] {
  const duplicates = extras.duplicates ?? 0
  return [
    { key: 'feeds', label: 'Feeds consultados', count: run.feedsChecked, tone: 'keep' },
    { key: 'leidos', label: 'Leídos de los feeds', count: run.rawItemsFound, tone: 'keep' },
    {
      // Items published before the lookback window — not a discard, just out of
      // the period — so it reads in a neutral colour.
      key: 'anteriores',
      label: 'Anteriores al período',
      count: nonNeg(run.rawItemsFound - run.itemsAfterDateFilter),
      tone: 'keep',
    },
    {
      key: 'drop_keywords',
      label: 'Descartados por palabras clave',
      count: nonNeg(run.itemsAfterDateFilter - run.itemsAfterKeyword),
      tone: 'drop',
    },
    {
      key: 'drop_etapa',
      label: 'Descartados por etapa',
      count: nonNeg(run.itemsAfterKeyword - run.itemsAfterStageGate),
      tone: 'drop',
    },
    { key: 'ya_conocidos', label: 'Ya conocidos', count: duplicates, tone: 'drop' },
    {
      key: 'cerrados',
      label: 'Cerrados o adjudicados',
      count: run.itemsExpired,
      tone: 'drop',
    },
    {
      // itemsPromoted = onboarding-sample opportunities promoted to the live
      // pipeline (they reappeared as a current, still-open tender and were marked
      // relevant during onboarding). Nothing to do with the generic-text pass.
      key: 'promovidas',
      label: 'Promovidas del registro inicial',
      count: run.itemsPromoted,
      tone: 'keep',
    },
    { key: 'a_ia', label: 'Enviados a la IA', count: run.itemsSentToAi, tone: 'keep' },
    { key: 'guardados', label: 'Guardados', count: run.opportunitiesSaved, tone: 'keep' },
  ]
}

/**
 * MAIL1.3: next to "Guardadas" in Ejecuciones — "· 3 ya cerradas (no se
 * analizaron)" for the candidates dropped before the AI because the call was
 * already closed (itemsExpired); null when there were none.
 */
export function closedBeforeAiLabel(count: number): string | null {
  if (count <= 0) return null
  return count === 1 ? '· 1 ya cerrada (no se analizó)' : `· ${count} ya cerradas (no se analizaron)`
}
