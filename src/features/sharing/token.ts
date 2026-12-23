import { createHash, randomBytes } from "node:crypto";

import {
  SHARE_TOKEN_BYTES,
  SHARE_TOKEN_LENGTH,
  SHARE_TOKEN_RE,
} from "@/features/sharing/share-core";

/**
 * Server-side token helpers. Raw tokens exist only in the create action
 * response and the public URL; only their SHA-256 hex hash is stored.
 */
export function hashShareToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

export function generateShareToken(): { token: string; tokenHash: string } {
  const token = randomBytes(SHARE_TOKEN_BYTES).toString("base64url");
  if (token.length !== SHARE_TOKEN_LENGTH || !SHARE_TOKEN_RE.test(token)) {
    throw new Error("Generated share token failed validation.");
  }
  return { token, tokenHash: hashShareToken(token) };
}
