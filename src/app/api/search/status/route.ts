import { NextResponse } from "next/server";

import { loadEmbeddingSettingsSummary } from "@/lib/embeddings/embedding-service";
import { createClient } from "@/lib/supabase/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Lightweight authenticated endpoint that lets the Search page shell render
 * immediately and hydrate active-provider embedding status without blocking
 * navigation. Never exposes credentials.
 */
export async function GET(): Promise<Response> {
  let supabase: Awaited<ReturnType<typeof createClient>>;
  try {
    supabase = await createClient();
  } catch {
    return NextResponse.json(
      { ok: false, error: "Service unavailable." },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }

  const { data, error } = await supabase.auth.getClaims();
  const userId = data?.claims?.sub;
  if (error || !userId) {
    return NextResponse.json(
      { ok: false, error: "Unauthorized." },
      { status: 401, headers: { "Cache-Control": "no-store" } },
    );
  }

  try {
    const summary = await loadEmbeddingSettingsSummary(userId, supabase);
    return NextResponse.json(
      { ok: true, data: summary },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch {
    return NextResponse.json(
      { ok: false, error: "Could not load search settings." },
      { status: 500, headers: { "Cache-Control": "no-store" } },
    );
  }
}
