import { checkRateLimit } from "@/lib/ai/rate-limit";

export const SHARE_VIEW_RATE_LIMIT = { limit: 60, windowMs: 60_000 } as const;

/**
 * Best-effort per-instance rate limit for public share page requests. Keys
 * include the client address only in memory. Multi-instance deployments need
 * a shared limiter (documented in the README).
 */
export function checkShareViewRateLimit(clientKey: string, now: number = Date.now()) {
  const key = `share-view:${clientKey.slice(0, 120) || "unknown"}`;
  return checkRateLimit(key, {
    limit: SHARE_VIEW_RATE_LIMIT.limit,
    windowMs: SHARE_VIEW_RATE_LIMIT.windowMs,
    now,
  });
}

/** Reads a client key from request headers without logging or storing it. */
export function shareClientKeyFromHeaders(getHeader: (name: string) => string | null): string {
  const forwarded = getHeader("x-forwarded-for")?.split(",")[0]?.trim();
  const realIp = getHeader("x-real-ip")?.trim();
  return (forwarded || realIp || "unknown").slice(0, 120);
}
