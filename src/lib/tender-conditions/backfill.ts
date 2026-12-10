import { DOCUMENTS_BUDGET } from './prompt'
import { SCHEMA_VERSION } from './schema'
import { MAX_ATTEMPTS } from './queue'

// Pure planning of `npm run conditions:backfill` (the script does the I/O).

export const DEFAULT_BACKFILL_LIMIT = 20
/** Characters per token for Spanish legal text (rough, on the safe side). */
const CHARS_PER_TOKEN = 3.5
/** System prompt + tool schema + call header. */
const FIXED_INPUT_TOKENS = 2500
/** A typical tool answer (summary, requirements, citations). */
export const ESTIMATED_OUTPUT_TOKENS = 2500

/** IDS=1389707,1383180 → ['1389707', '1383180'] (empty → null = no filter). */
export function parseIdList(value: string | undefined): string[] | null {
  const ids = (value ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
  return ids.length ? [...new Set(ids)] : null
}

/** LIMIT as a positive integer, else the default. */
export function parseLimit(value: string | undefined): number {
  const n = Number(value)
  return Number.isInteger(n) && n > 0 ? n : DEFAULT_BACKFILL_LIMIT
}

/**
 * The calls to process: the candidates (in order) that are in global_tenders
 * and still need conditions — no READY of the current schema version, and
 * neither NO_DOCUMENTS nor a FAILED row out of attempts unless `force` —
 * capped at `limit`. Calls named in IDS are always taken.
 */
export function planConditionsBackfill(input: {
  candidates: readonly string[]
  known: ReadonlySet<string>
  existing: ReadonlyMap<string, { status: string; schemaVersion: number; attempts: number }>
  ids: readonly string[] | null
  limit: number
  force?: boolean
}): { take: string[]; skippedReady: number; skippedSettled: number; unknown: number } {
  const pool = input.ids ?? [...new Set(input.candidates)]
  let skippedReady = 0
  let skippedSettled = 0
  let unknown = 0
  const take: string[] = []
  for (const id of pool) {
    if (!input.known.has(id)) {
      unknown++
      continue
    }
    const row = input.existing.get(id)
    if (row && !input.ids) {
      if (row.status === 'READY' && row.schemaVersion === SCHEMA_VERSION) {
        skippedReady++
        continue
      }
      const settled =
        (row.status === 'NO_DOCUMENTS' && row.schemaVersion === SCHEMA_VERSION) ||
        (row.status === 'FAILED' && row.attempts >= MAX_ATTEMPTS)
      if (settled && !input.force) {
        skippedSettled++
        continue
      }
    }
    if (take.length < input.limit) take.push(id)
  }
  return { take, skippedReady, skippedSettled, unknown }
}

/** Input tokens of one extraction with `chars` of document text (null = unknown: the budget). */
export function estimateInputTokens(chars: number | null): number {
  const text = Math.min(chars ?? DOCUMENTS_BUDGET, DOCUMENTS_BUDGET)
  return FIXED_INPUT_TOKENS + Math.ceil(text / CHARS_PER_TOKEN)
}
