import { NextResponse } from "next/server";

import { listHighlights } from "@/features/highlights/queries";
import { createClient } from "@/lib/supabase/server";

export const runtime = "nodejs";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Owner-scoped highlight search for the /highlights view.
 *
 * Reads only through the RLS client, so a request can never see another user's
 * rows. Query text and paging are bounded.
 */
export async function GET(request: Request) {
  let supabase;
  try {
    supabase = await createClient();
  } catch {
    return NextResponse.json({ ok: false, error: "Database unavailable." }, { status: 500 });
  }

  const { data, error } = await supabase.auth.getClaims();
  if (error || !data?.claims?.sub) {
    return NextResponse.json(
      { ok: false, error: "Sign in to search highlights." },
      { status: 401 },
    );
  }

  const params = new URL(request.url).searchParams;
  const q = (params.get("q") ?? "").slice(0, 200);
  const tag = params.get("tag") ?? "";
  const offset = Number.parseInt(params.get("offset") ?? "0", 10);
  const limit = Number.parseInt(params.get("limit") ?? "20", 10);

  try {
    const result = await listHighlights(
      { q: q || undefined, tagId: UUID_RE.test(tag) ? tag : undefined },
      Number.isFinite(offset) ? Math.max(0, offset) : 0,
      Number.isFinite(limit) ? Math.min(50, Math.max(1, limit)) : 20,
    );
    return NextResponse.json(
      { ok: true, data: result },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch {
    return NextResponse.json(
      {
        ok: false,
        error: "Highlights are not set up yet. Apply the Phase 7 migration and try again.",
      },
      { status: 500 },
    );
  }
}
