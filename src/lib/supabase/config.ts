/**
 * Supabase environment configuration and validation.
 *
 * Public values (URL + publishable key) are safe for the browser.
 * The secret key is read only by the server-only administrative client.
 * Error messages never include credential values.
 */

export class SupabaseConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SupabaseConfigError";
  }
}

function normalizeUrl(raw: string | undefined): string | null {
  const value = raw?.trim();
  if (!value) return null;
  try {
    const parsed = new URL(value);
    const isLocal = parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1";
    if (parsed.protocol !== "https:" && !(isLocal && parsed.protocol === "http:")) return null;
    return value.replace(/\/+$/, "");
  } catch {
    return null;
  }
}

function readPublicKey(raw: string | undefined): string | null {
  const value = raw?.trim();
  if (!value) return null;
  if (value.startsWith("sb_secret_")) {
    throw new SupabaseConfigError(
      "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY contains a secret key. Never expose the secret key to the browser. Use the sb_publishable_... key instead.",
    );
  }
  return value;
}

/** True when the public Supabase settings are present and valid. */
export function isSupabaseConfigured(): boolean {
  try {
    return Boolean(
      normalizeUrl(process.env.NEXT_PUBLIC_SUPABASE_URL) &&
      readPublicKey(process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY),
    );
  } catch {
    return false;
  }
}

export interface SupabasePublicConfig {
  url: string;
  publishableKey: string;
}

/** Browser-safe configuration: project URL + publishable key. */
export function getSupabasePublicConfig(): SupabasePublicConfig {
  const url = normalizeUrl(process.env.NEXT_PUBLIC_SUPABASE_URL);
  if (!url) {
    throw new SupabaseConfigError(
      "Supabase is not configured. Set NEXT_PUBLIC_SUPABASE_URL to your project URL in .env.local.",
    );
  }
  const publishableKey = readPublicKey(process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY);
  if (!publishableKey) {
    throw new SupabaseConfigError(
      "Supabase is not configured. Set NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY to your sb_publishable_... key in .env.local.",
    );
  }
  return { url, publishableKey };
}

export interface SupabaseAdminConfig {
  url: string;
  secretKey: string;
}

/**
 * Server-only configuration for trusted elevated operations.
 * Only the administrative client module calls this function.
 */
export function getSupabaseAdminConfig(): SupabaseAdminConfig {
  const url = normalizeUrl(process.env.NEXT_PUBLIC_SUPABASE_URL);
  if (!url) {
    throw new SupabaseConfigError(
      "Supabase is not configured. Set NEXT_PUBLIC_SUPABASE_URL to your project URL in .env.local.",
    );
  }
  const secretKey = process.env.SUPABASE_SECRET_KEY?.trim();
  if (!secretKey) {
    throw new SupabaseConfigError(
      "SUPABASE_SECRET_KEY is not set. Administrative operations need the sb_secret_... key in .env.local.",
    );
  }
  if (secretKey.startsWith("sb_publishable_") || secretKey.startsWith("eyJ")) {
    throw new SupabaseConfigError(
      "SUPABASE_SECRET_KEY must contain the modern sb_secret_... key, not a publishable or legacy key.",
    );
  }
  return { url, secretKey };
}
