import { NextResponse } from "next/server";

import { listReminders } from "@/features/reminders/queries";
import { REMINDER_BUCKETS, type ReminderBucket } from "@/features/reminders/schemas";
import { createClient } from "@/lib/supabase/server";

export const runtime = "nodejs";

/** Owner-scoped reminder list for one bucket (RLS applies). */
export async function GET(request: Request) {
  let supabase;
  try {
    supabase = await createClient();
  } catch {
    return NextResponse.json({ ok: false, error: "Database unavailable." }, { status: 500 });
  }

  const { data, error } = await supabase.auth.getClaims();
  if (error || !data?.claims?.sub) {
    return NextResponse.json({ ok: false, error: "Sign in to see reminders." }, { status: 401 });
  }

  const params = new URL(request.url).searchParams;
  const raw = params.get("bucket") ?? "upcoming";
  const bucket: ReminderBucket = (REMINDER_BUCKETS as readonly string[]).includes(raw)
    ? (raw as ReminderBucket)
    : "upcoming";

  try {
    const result = await listReminders({ bucket }, 0, 50);
    return NextResponse.json(
      { ok: true, data: result },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch {
    return NextResponse.json(
      {
        ok: false,
        error: "Reminders are not set up yet. Apply the Phase 7 migration and try again.",
      },
      { status: 500 },
    );
  }
}
