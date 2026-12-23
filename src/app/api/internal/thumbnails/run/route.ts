import { NextResponse } from "next/server";

import { verifyCronAuthorization } from "@/lib/thumbnails/cron-auth";
import { runScheduledThumbnailMaintenance } from "@/lib/thumbnails/thumbnail-worker";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Prevents overlapping ticks inside one warm serverless instance. Across
// multiple instances, Postgres FOR UPDATE SKIP LOCKED prevents duplicate claims.
let workerRunning = false;

async function handleRun(request: Request): Promise<NextResponse> {
  const auth = verifyCronAuthorization(
    request.headers.get("authorization"),
    process.env.CRON_SECRET,
  );
  if (!auth.ok) {
    return NextResponse.json(
      { ok: false, error: auth.error },
      { status: auth.status, headers: { "Cache-Control": "no-store" } },
    );
  }

  if (workerRunning) {
    return NextResponse.json(
      { ok: true, status: "skipped", reason: "already_running" },
      { status: 200, headers: { "Cache-Control": "no-store" } },
    );
  }

  workerRunning = true;
  try {
    const summary = await runScheduledThumbnailMaintenance({
      backfillLimit: 15,
      jobLimit: 8,
      cleanupLimit: 15,
    });
    const status = summary.thumbnails.processorUnavailable ? 503 : 200;
    return NextResponse.json(
      { ok: !summary.thumbnails.processorUnavailable, status: "completed", summary },
      { status, headers: { "Cache-Control": "no-store" } },
    );
  } catch {
    return NextResponse.json(
      { ok: false, error: "Thumbnail maintenance failed." },
      { status: 500, headers: { "Cache-Control": "no-store" } },
    );
  } finally {
    workerRunning = false;
  }
}

export async function POST(request: Request): Promise<NextResponse> {
  return handleRun(request);
}

// Vercel Cron issues GET requests with `Authorization: Bearer <CRON_SECRET>`.
export async function GET(request: Request): Promise<NextResponse> {
  return handleRun(request);
}
