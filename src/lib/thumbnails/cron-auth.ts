import { createHash, timingSafeEqual } from "node:crypto";

/**
 * Constant-time authorization helper for internal scheduled worker routes.
 * Fails closed when CRON_SECRET is missing, blank or shorter than 16 characters.
 */
export const MIN_CRON_SECRET_LENGTH = 16;

export type CronAuthResult = { ok: true } | { ok: false; status: 401 | 503; error: string };

function sha256(value: string): Buffer {
  return createHash("sha256").update(value, "utf8").digest();
}

export function verifyCronAuthorization(
  authorizationHeader: string | null | undefined,
  configuredSecret: string | null | undefined,
): CronAuthResult {
  const secret = (configuredSecret ?? "").trim();
  if (secret.length < MIN_CRON_SECRET_LENGTH) {
    return { ok: false, status: 503, error: "Worker authorization is not configured." };
  }

  const header = (authorizationHeader ?? "").trim();
  if (!header.toLowerCase().startsWith("bearer ")) {
    return { ok: false, status: 401, error: "Unauthorized." };
  }

  const supplied = header.slice(7).trim();
  if (!supplied) {
    return { ok: false, status: 401, error: "Unauthorized." };
  }

  // Hash both sides to fixed 32-byte digests so timingSafeEqual never throws
  // or leaks secret length.
  const expectedDigest = sha256(secret);
  const suppliedDigest = sha256(supplied);
  if (!timingSafeEqual(expectedDigest, suppliedDigest)) {
    return { ok: false, status: 401, error: "Unauthorized." };
  }

  return { ok: true };
}
