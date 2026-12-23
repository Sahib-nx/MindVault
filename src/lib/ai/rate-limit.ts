/**
 * Small in-memory per-user rate limiter for AI actions.
 *
 * This is a basic per-instance guard for Phase 4. Serverless deployments with
 * multiple instances need a shared limiter (for example Redis or Postgres)
 * later; provider-side limits still apply regardless.
 */

interface Bucket {
  count: number;
  resetAt: number;
}

const buckets = new Map<string, Bucket>();

export interface RateLimitOptions {
  limit: number;
  windowMs: number;
  now?: number;
}

export interface RateLimitResult {
  allowed: boolean;
  retryAfterMs: number;
}

export function checkRateLimit(key: string, options: RateLimitOptions): RateLimitResult {
  const now = options.now ?? Date.now();
  const existing = buckets.get(key);

  if (!existing || existing.resetAt <= now) {
    if (buckets.size > 5000) {
      for (const [bucketKey, bucket] of buckets) {
        if (bucket.resetAt <= now) buckets.delete(bucketKey);
      }
      // Bound memory if many unexpired keys arrive (for example spoofed
      // public client keys). Evict the oldest bucket entries first.
      while (buckets.size > 5000) {
        const oldest = buckets.keys().next().value;
        if (oldest === undefined) break;
        buckets.delete(oldest);
      }
    }
    buckets.set(key, { count: 1, resetAt: now + options.windowMs });
    return { allowed: true, retryAfterMs: 0 };
  }

  if (existing.count >= options.limit) {
    return { allowed: false, retryAfterMs: existing.resetAt - now };
  }

  existing.count += 1;
  return { allowed: true, retryAfterMs: 0 };
}

/** Test helper: clears all in-memory buckets. */
export function resetRateLimiter(): void {
  buckets.clear();
}
