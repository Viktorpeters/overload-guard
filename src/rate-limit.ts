export interface RateLimitOptions {
  /** Requests allowed per window for one client. */
  limit: number;
  /** Window length in milliseconds. */
  windowMs: number;
  /** Most clients tracked at once; the oldest are forgotten first. */
  maxKeys?: number;
}

export interface RateDecision {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

/**
 * A per-client token bucket kept in memory. One noisy client gets a 429;
 * everyone else is unaffected. For more than one instance, put the same
 * logic in Redis (see the README).
 */
export class TokenBucket {
  private readonly buckets = new Map<string, { tokens: number; updated: number }>();
  private readonly ratePerMs: number;
  private readonly maxKeys: number;

  constructor(private readonly opts: RateLimitOptions) {
    if (opts.limit < 1 || opts.windowMs < 1) throw new RangeError("limit and windowMs must be positive");
    this.ratePerMs = opts.limit / opts.windowMs;
    this.maxKeys = opts.maxKeys ?? 50_000;
  }

  take(key: string, now = Date.now()): RateDecision {
    let b = this.buckets.get(key);
    if (!b) {
      if (this.buckets.size >= this.maxKeys) {
        const oldest = this.buckets.keys().next().value;
        if (oldest !== undefined) this.buckets.delete(oldest);
      }
      b = { tokens: this.opts.limit, updated: now };
    } else {
      this.buckets.delete(key); // re-insert to keep insertion order = recency
      b.tokens = Math.min(this.opts.limit, b.tokens + (now - b.updated) * this.ratePerMs);
      b.updated = now;
    }
    this.buckets.set(key, b);
    if (b.tokens >= 1) {
      b.tokens -= 1;
      return { allowed: true, remaining: Math.floor(b.tokens), retryAfterSeconds: 0 };
    }
    return { allowed: false, remaining: 0, retryAfterSeconds: Math.max(1, Math.ceil((1 - b.tokens) / this.ratePerMs / 1000)) };
  }
}
