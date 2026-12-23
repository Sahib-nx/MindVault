import "server-only";

import { createClient } from "@/lib/supabase/server";
import type { ReminderBucket } from "@/features/reminders/schemas";
import type { ReminderStatus } from "@/lib/reminder-time";

export interface Reminder {
  id: string;
  resourceId: string;
  resourceTitle: string;
  title: string;
  description: string;
  scheduledAt: string;
  timezone: string;
  status: ReminderStatus;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

interface ReminderRow {
  id: string;
  resource_id: string;
  title: string;
  description: string | null;
  scheduled_at: string;
  timezone: string | null;
  status: string;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
  resources?: { title: string | null } | { title: string | null }[] | null;
}

const REMINDER_COLUMNS =
  "id, resource_id, title, description, scheduled_at, timezone, status, completed_at, created_at, updated_at, resources(title)";

export function mapReminderRow(row: ReminderRow): Reminder {
  const resource = Array.isArray(row.resources) ? row.resources[0] : row.resources;
  return {
    id: row.id,
    resourceId: row.resource_id,
    resourceTitle: resource?.title?.trim() || "Saved resource",
    title: row.title ?? "Reminder",
    description: row.description ?? "",
    scheduledAt: row.scheduled_at,
    timezone: row.timezone?.trim() || "UTC",
    status: row.status === "completed" ? "completed" : "pending",
    completedAt: row.completed_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export interface ReminderListResult {
  reminders: Reminder[];
  total: number;
  counts: Record<ReminderBucket, number>;
}

/** Owner-scoped reminder list for one bucket, plus counts for every bucket. */
export async function listReminders(
  filters: { bucket?: ReminderBucket; resourceId?: string } = {},
  offset = 0,
  limit = 20,
): Promise<ReminderListResult> {
  const supabase = await createClient();
  const { data: claims } = await supabase.auth.getClaims();
  const userId = claims?.claims?.sub;
  const emptyCounts: Record<ReminderBucket, number> = { upcoming: 0, overdue: 0, completed: 0 };
  if (!userId) return { reminders: [], total: 0, counts: emptyCounts };

  const safeOffset = Math.max(0, Math.floor(offset));
  const safeLimit = Math.min(50, Math.max(1, Math.floor(limit)));
  const nowIso = new Date().toISOString();
  const bucket = filters.bucket ?? "upcoming";

  const base = () => {
    let query = supabase.from("resource_reminders").select(REMINDER_COLUMNS, { count: "exact" });
    if (filters.resourceId) query = query.eq("resource_id", filters.resourceId);
    return query;
  };

  // Separate head-only builders for the counts; a PostgREST builder can only
  // carry one select projection.
  const countQuery = () => {
    let query = supabase.from("resource_reminders").select("id", { count: "exact", head: true });
    if (filters.resourceId) query = query.eq("resource_id", filters.resourceId);
    return query;
  };

  const [countsResult, pageResult] = await Promise.all([
    Promise.all([
      countQuery().eq("status", "pending").gte("scheduled_at", nowIso),
      countQuery().eq("status", "pending").lt("scheduled_at", nowIso),
      countQuery().eq("status", "completed"),
    ]),
    (() => {
      let query = base();
      if (bucket === "completed") {
        query = query.eq("status", "completed").order("completed_at", { ascending: false });
      } else if (bucket === "overdue") {
        query = query.eq("status", "pending").lt("scheduled_at", nowIso).order("scheduled_at", {
          ascending: true,
        });
      } else {
        query = query.eq("status", "pending").gte("scheduled_at", nowIso).order("scheduled_at", {
          ascending: true,
        });
      }
      return query.range(safeOffset, safeOffset + safeLimit - 1);
    })(),
  ]);

  const [upcoming, overdue, completed] = countsResult;
  const firstError = upcoming.error ?? overdue.error ?? completed.error ?? pageResult.error;
  if (firstError) throw new Error(`listReminders failed: ${firstError.message}`);

  const rows = (pageResult.data ?? []) as unknown as ReminderRow[];
  return {
    reminders: rows.map(mapReminderRow),
    total: pageResult.count ?? rows.length,
    counts: {
      upcoming: upcoming.count ?? 0,
      overdue: overdue.count ?? 0,
      completed: completed.count ?? 0,
    },
  };
}

export async function getRemindersForResource(resourceId: string): Promise<Reminder[]> {
  const [upcoming, overdue, completed] = await Promise.all([
    listReminders({ resourceId, bucket: "upcoming" }, 0, 10),
    listReminders({ resourceId, bucket: "overdue" }, 0, 10),
    listReminders({ resourceId, bucket: "completed" }, 0, 10),
  ]);
  return [...overdue.reminders, ...upcoming.reminders, ...completed.reminders];
}
