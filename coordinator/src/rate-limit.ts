// Small in-memory rate limiter (fixed windows per client IP). Enough to keep one
// client from flooding a single coordinator; behind a proxy set HL_TRUST_PROXY=1
// so the client address comes from the proxy's X-Forwarded-For header.
export interface Limit {
  /** Requests allowed per window. */
  max: number;
  windowMs: number;
}

export class RateLimiter {
  private hits = new Map<string, { start: number; n: number }>();
  constructor(private now: () => number = Date.now) {}

  /** Returns seconds to wait, or 0 when the request may go ahead. */
  take(key: string, limit: Limit): number {
    const t = this.now();
    const h = this.hits.get(key);
    if (!h || t - h.start >= limit.windowMs) {
      this.hits.set(key, { start: t, n: 1 });
      if (this.hits.size > 50_000) this.sweep(t, limit.windowMs);
      return 0;
    }
    if (h.n >= limit.max) return Math.ceil((h.start + limit.windowMs - t) / 1000);
    h.n++;
    return 0;
  }

  private sweep(t: number, windowMs: number) {
    for (const [k, h] of this.hits) if (t - h.start >= windowMs) this.hits.delete(k);
  }
}
