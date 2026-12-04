// A tiny in-memory sliding-window rate limiter. Best-effort and per server
// instance (not shared across replicas) — enough to blunt abuse of public
// endpoints without extra infrastructure. Pure and injectable `now` for tests.

export interface RateLimiter {
  /** Records a hit for `key`; returns true when the key is over the limit. */
  check(key: string, now?: number): boolean
  /** True when `key` is already at the limit. Records nothing. */
  isLimited(key: string, now?: number): boolean
  /** Records a hit for `key` without checking (pair with isLimited). */
  record(key: string, now?: number): void
}

export function createRateLimiter(max: number, windowMs: number): RateLimiter {
  const hits = new Map<string, number[]>()

  function recent(key: string, now: number): number[] {
    const list = (hits.get(key) ?? []).filter((t) => now - t < windowMs)
    hits.set(key, list)
    return list
  }

  return {
    check(key: string, now: number = Date.now()): boolean {
      const list = recent(key, now)
      if (list.length >= max) return true
      list.push(now)
      return false
    },
    isLimited(key: string, now: number = Date.now()): boolean {
      return recent(key, now).length >= max
    },
    record(key: string, now: number = Date.now()): void {
      recent(key, now).push(now)
    },
  }
}
