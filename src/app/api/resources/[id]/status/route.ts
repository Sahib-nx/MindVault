import { NextResponse } from "next/server";

import { isUuid } from "@/features/library/schemas";
import { createClient } from "@/lib/supabase/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Lightweight authenticated status endpoint for ResourceDetail polling.
 *
 * Returns ONLY processing statuses, safe error codes and optional generated
 * metadata for one owner-verified resource — never joins notes, highlights,
 * reminders, shares or recommendations, and never triggers a full RSC render.
 */
export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const { id } = await context.params;
  const resourceId = decodeURIComponent(id).trim();
  if (!isUuid(resourceId)) {
    return NextResponse.json(
      { ok: false, error: "Invalid identifier." },
      { status: 400, headers: { "Cache-Control": "no-store" } },
    );
  }

  let supabase: Awaited<ReturnType<typeof createClient>>;
  try {
    supabase = await createClient();
  } catch {
    return NextResponse.json(
      { ok: false, error: "Service unavailable." },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }

  const { data: authData, error: authError } = await supabase.auth.getClaims();
  const userId = authData?.claims?.sub;
  if (authError || !userId) {
    return NextResponse.json(
      { ok: false, error: "Unauthorized." },
      { status: 401, headers: { "Cache-Control": "no-store" } },
    );
  }

  const { data, error } = await supabase
    .from("resources")
    .select(
      "enrichment_status, enrichment_error_code, extraction_status, extraction_error_code, thumbnail_status, ai_summary, title, description, resource_type",
    )
    .eq("id", resourceId)
    .eq("user_id", userId)
    .maybeSingle();

  if (error) {
    return NextResponse.json(
      { ok: false, error: "Could not load status." },
      { status: 500, headers: { "Cache-Control": "no-store" } },
    );
  }
  if (!data) {
    return NextResponse.json(
      { ok: false, error: "Not found." },
      { status: 404, headers: { "Cache-Control": "no-store" } },
    );
  }

  const row = data as {
    enrichment_status: string | null;
    enrichment_error_code: string | null;
    extraction_status: string | null;
    extraction_error_code: string | null;
    thumbnail_status: string | null;
    ai_summary: string | null;
    title: string | null;
    description: string | null;
    resource_type: string | null;
  };

  return NextResponse.json(
    {
      ok: true,
      data: {
        enrichmentStatus: row.enrichment_status ?? "not_requested",
        enrichmentErrorCode: row.enrichment_error_code ?? null,
        extractionStatus: row.extraction_status ?? "not_requested",
        extractionErrorCode: row.extraction_error_code ?? null,
        thumbnailStatus: row.thumbnail_status ?? "not_requested",
        aiSummary: row.ai_summary?.trim() || null,
        title: row.title ?? null,
        description: row.description ?? null,
        resourceType: row.resource_type ?? null,
      },
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
