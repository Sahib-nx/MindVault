import { NextResponse, type NextRequest } from "next/server";
import type { EmailOtpType } from "@supabase/supabase-js";

import { safeNextPath } from "@/lib/auth/paths";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { createClient } from "@/lib/supabase/server";

/**
 * Auth callback for email confirmation and password reset links.
 *
 * Supports both link styles:
 * - PKCE:      /auth/callback?code=...&next=/reset-password
 * - Token hash: /auth/callback?token_hash=...&type=recovery&next=/reset-password
 *
 * Only same-site relative `next` paths are accepted.
 */
export async function GET(request: NextRequest) {
  const { searchParams, origin } = new URL(request.url);
  const next = safeNextPath(searchParams.get("next"));
  const code = searchParams.get("code");
  const tokenHash = searchParams.get("token_hash");
  const type = searchParams.get("type");

  if (!isSupabaseConfigured()) {
    return NextResponse.redirect(new URL("/login?error=link", origin));
  }

  try {
    const supabase = await createClient();

    if (code) {
      const { error } = await supabase.auth.exchangeCodeForSession(code);
      if (!error) {
        return NextResponse.redirect(new URL(next, origin));
      }
    } else if (tokenHash && type) {
      const { error } = await supabase.auth.verifyOtp({
        token_hash: tokenHash,
        type: type as EmailOtpType,
      });
      if (!error) {
        return NextResponse.redirect(new URL(next, origin));
      }
    }
  } catch {
    // Fall through to the safe error redirect below.
  }

  return NextResponse.redirect(new URL("/login?error=link", origin));
}
