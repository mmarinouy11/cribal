// What a Claude call costs, from its usage (USD per million tokens, Anthropic
// first-party list prices). Update when a model or a price changes; a model
// missing here is estimated at the most expensive known rate (never zero).

export interface ModelPrice {
  input: number
  output: number
  /** 5-minute cache write (1.25x input). */
  cacheWrite: number
  /** Cache read (0.1x input). */
  cacheRead: number
}

export const MODEL_PRICES_PER_MTOK: Readonly<Record<string, ModelPrice>> = {
  'claude-sonnet-4-6': { input: 3, output: 15, cacheWrite: 3.75, cacheRead: 0.3 },
  'claude-opus-4-6': { input: 5, output: 25, cacheWrite: 6.25, cacheRead: 0.5 },
  'claude-haiku-4-5': { input: 1, output: 5, cacheWrite: 1.25, cacheRead: 0.1 },
  // Prompts up to 100K tokens (the triage batches are far below that).
  'claude-haiku-5-5': { input: 0.1, output: 0.5, cacheWrite: 0.125, cacheRead: 0.01 },
}

const FALLBACK: ModelPrice = { input: 5, output: 25, cacheWrite: 6.25, cacheRead: 0.5 }

/** Usage with the input split: `inputTokens` is the TOTAL input (uncached + cache writes + cache reads). */
export interface PricedUsage {
  inputTokens: number
  outputTokens: number
  cacheWriteTokens: number
  cacheReadTokens: number
}

/** Input tokens billed at the full rate (neither written to nor read from the cache). */
export function uncachedInput(u: PricedUsage): number {
  return Math.max(0, u.inputTokens - u.cacheWriteTokens - u.cacheReadTokens)
}

/** Estimated cost in USD (pure). */
export function usageCostUsd(model: string, u: PricedUsage): number {
  const p = MODEL_PRICES_PER_MTOK[model] ?? FALLBACK
  return (uncachedInput(u) * p.input + u.cacheWriteTokens * p.cacheWrite + u.cacheReadTokens * p.cacheRead + u.outputTokens * p.output) / 1_000_000
}

/** "USD 0,42". */
export function usdText(usd: number): string {
  return `USD ${usd.toLocaleString('es-UY', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}
