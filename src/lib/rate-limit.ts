// A tiny in-memory sliding-window rate limiter. Best-effort and per server
// instance (not shared across replicas) — enough to blunt abuse of public
// endpoints without extra infrastructure. Pure and injectable `now` for tests.

export interface RateLimiter {
  /** Records a hit for `key`; returns true when the key is over the limit. */
  check(key: string, now?: number): boolean
}

export function createRateLimiter(max: number, windowMs: number): RateLimiter {
  const hits = new Map<string, number[]>()
  return {
    check(key: string, now: number = Date.now()): boolean {
      const recent = (hits.get(key) ?? []).filter((t) => now - t < windowMs)
      if (recent.length >= max) {
        hits.set(key, recent)
        return true
      }
      recent.push(now)
      hits.set(key, recent)
      return false
    },
  }
}
