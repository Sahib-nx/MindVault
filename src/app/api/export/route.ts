import { NextResponse } from "next/server";

import { checkRateLimit } from "@/lib/ai/rate-limit";
import { createClient } from "@/lib/supabase/server";
import { buildPersonalExportCsv, loadPersonalExport } from "@/lib/export/personal-export";

export const runtime = "nodejs";

function filename(extension: "json" | "csv"): string {
  const stamp = new Date().toISOString().slice(0, 10);
  return `mindvault-export-${stamp}.${extension}`;
}

/**
 * Personal library export.
 *
 * Identity comes from the verified session; the user id is never read from the
 * request. Only the caller's rows are exported (RLS), no credential table is
 * read, and no secret or token can appear in the payload.
 */
export async function GET(request: Request) {
  let supabase;
  try {
    supabase = await createClient();
  } catch {
    return NextResponse.json(
      { ok: false, error: "Could not reach the database. Try again." },
      { status: 500 },
    );
  }

  const { data, error } = await supabase.auth.getClaims();
  const userId = data?.claims?.sub;
  if (error || !userId) {
    return NextResponse.json({ ok: false, error: "Sign in to export." }, { status: 401 });
  }

  // Exports scan the whole library, so they are limited per user.
  const limit = checkRateLimit(`export:${userId}`, { limit: 6, windowMs: 10 * 60_000 });
  if (!limit.allowed) {
    return NextResponse.json(
      { ok: false, error: "Too many exports. Try again in a few minutes." },
      {
        status: 429,
        headers: { "Retry-After": String(Math.ceil(limit.retryAfterMs / 1000)) },
      },
    );
  }

  const format = new URL(request.url).searchParams.get("format") === "csv" ? "csv" : "json";

  try {
    const exportData = await loadPersonalExport(supabase);

    if (format === "csv") {
      return new NextResponse(buildPersonalExportCsv(exportData), {
        status: 200,
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="${filename("csv")}"`,
          "Cache-Control": "no-store",
        },
      });
    }

    return new NextResponse(JSON.stringify(exportData, null, 2), {
      status: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": `attachment; filename="${filename("json")}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (caught) {
    const message = caught instanceof Error ? caught.message : "Export failed.";
    return NextResponse.json(
      {
        ok: false,
        error: message.includes("does not exist")
          ? "Export is not set up yet. Apply the Phase 7 migration and try again."
          : "Could not build the export. Try again.",
      },
      { status: 500 },
    );
  }
}
