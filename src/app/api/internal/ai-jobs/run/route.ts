import { NextResponse } from "next/server";

import { isEncryptionKeyConfigured } from "@/lib/ai/encryption";
import { processEmbeddingJobsForAllUsers } from "@/lib/embeddings/embedding-worker";
import { processEnrichmentJobsForAllUsers } from "@/lib/enrichment/enrichment-worker";
import { verifyCronAuthorization } from "@/lib/thumbnails/cron-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

// In-process overlap guard; across instances Postgres FOR UPDATE SKIP LOCKED
// prevents duplicate job execution.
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

  if (!isEncryptionKeyConfigured()) {
    return NextResponse.json(
      { ok: false, error: "Encryption key is not configured." },
      { status: 503, headers: { "Cache-Control": "no-store" } },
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
    const enrichment = await processEnrichmentJobsForAllUsers({ limit: 5 });
    const embeddings = await processEmbeddingJobsForAllUsers({ limit: 8 });
    return NextResponse.json(
      { ok: true, status: "completed", enrichment, embeddings },
      { status: 200, headers: { "Cache-Control": "no-store" } },
    );
  } catch {
    return NextResponse.json(
      { ok: false, error: "AI job maintenance failed." },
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
