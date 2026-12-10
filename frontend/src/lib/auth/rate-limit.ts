/** Sliding-window limiter, in memory (one server instance). */
export class RateLimiter {
  private readonly hits = new Map<string, number[]>();
  constructor(private readonly max: number, private readonly windowMs: number) {}

  /** true = allowed (and counted). */
  take(key: string, now = Date.now()): boolean {
    const recent = (this.hits.get(key) ?? []).filter((time) => now - time < this.windowMs);
    if (recent.length >= this.max) { this.hits.set(key, recent); return false; }
    recent.push(now);
    this.hits.set(key, recent);
    if (this.hits.size > 5000) for (const [k, times] of this.hits) if (!times.some((time) => now - time < this.windowMs)) this.hits.delete(k);
    return true;
  }
}

const shared = globalThis as unknown as { __sietLimiters?: Record<string, RateLimiter> };
/** One limiter per name for the whole process. */
export function limiter(name: string, max: number, windowMs: number): RateLimiter {
  shared.__sietLimiters ??= {};
  return (shared.__sietLimiters[`${name}:${max}:${windowMs}`] ??= new RateLimiter(max, windowMs));
}
