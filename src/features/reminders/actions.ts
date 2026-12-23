"use server";

import { revalidatePath } from "next/cache";

import {
  createReminderInputSchema,
  reminderIdInputSchema,
  updateReminderInputSchema,
  type CreateReminderInput,
  type UpdateReminderInput,
} from "@/features/reminders/schemas";
import { mapReminderRow, type Reminder } from "@/features/reminders/queries";
import { createClient } from "@/lib/supabase/server";

export interface ReminderActionResult<T = null> {
  ok: boolean;
  data?: T;
  error?: string;
  code?: "auth" | "invalid" | "not_found" | "database_error";
}

const REMINDER_COLUMNS =
  "id, resource_id, title, description, scheduled_at, timezone, status, completed_at, created_at, updated_at, resources(title)";

const SESSION_ERROR = "Your session has ended. Sign in again.";
const GENERIC_ERROR = "Could not save the reminder. Try again.";

async function getAuthContext() {
  try {
    const supabase = await createClient();
    const { data, error } = await supabase.auth.getClaims();
    const userId = data?.claims?.sub;
    if (error || !userId) return null;
    return { supabase, userId };
  } catch {
    return null;
  }
}

function errorMessage(error: unknown, fallback: string): string {
  const code = (error as { code?: string } | null)?.code;
  if (code === "42501") return "You can only set reminders for resources in your own library.";
  if (code === "23503") return "That resource is no longer in your library.";
  if (code === "42P01" || code === "PGRST205") {
    return "Reminders are not set up yet. Apply the Phase 7 migration in Supabase and try again.";
  }
  return fallback;
}

function revalidateReminders(resourceId?: string) {
  revalidatePath("/reminders", "layout");
  revalidatePath("/", "layout");
  if (resourceId) revalidatePath(`/resources/${resourceId}`);
}

function fieldsFrom(input: {
  title: string;
  description?: string;
  scheduledAt: string;
  timezone: string;
}) {
  return {
    title: input.title.trim(),
    description: input.description?.trim() || null,
    scheduled_at: input.scheduledAt,
    timezone: input.timezone.trim(),
  };
}

export async function createReminderAction(
  input: CreateReminderInput,
): Promise<ReminderActionResult<Reminder>> {
  const parsed = createReminderInputSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, code: "invalid", error: parsed.error.issues[0]?.message };
  }
  const auth = await getAuthContext();
  if (!auth) return { ok: false, code: "auth", error: SESSION_ERROR };

  const { data, error } = await auth.supabase
    .from("resource_reminders")
    .insert({
      user_id: auth.userId,
      resource_id: parsed.data.resourceId,
      ...fieldsFrom(parsed.data),
      status: "pending",
      completed_at: null,
    })
    .select(REMINDER_COLUMNS)
    .single();

  if (error || !data) {
    return { ok: false, code: "database_error", error: errorMessage(error, GENERIC_ERROR) };
  }

  revalidateReminders(parsed.data.resourceId);
  return { ok: true, data: mapReminderRow(data as never) };
}

export async function updateReminderAction(
  input: UpdateReminderInput,
): Promise<ReminderActionResult<Reminder>> {
  const parsed = updateReminderInputSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, code: "invalid", error: parsed.error.issues[0]?.message };
  }
  const auth = await getAuthContext();
  if (!auth) return { ok: false, code: "auth", error: SESSION_ERROR };

  const { data, error } = await auth.supabase
    .from("resource_reminders")
    .update({ ...fieldsFrom(parsed.data), resource_id: parsed.data.resourceId })
    .eq("id", parsed.data.id)
    .eq("user_id", auth.userId)
    .select(REMINDER_COLUMNS)
    .maybeSingle();

  if (error) {
    return { ok: false, code: "database_error", error: errorMessage(error, GENERIC_ERROR) };
  }
  if (!data) return { ok: false, code: "not_found", error: "This reminder no longer exists." };

  revalidateReminders(parsed.data.resourceId);
  return { ok: true, data: mapReminderRow(data as never) };
}

export async function completeReminderAction(input: {
  id: string;
}): Promise<ReminderActionResult<Reminder>> {
  return setReminderCompleted(input, true);
}

export async function reopenReminderAction(input: {
  id: string;
}): Promise<ReminderActionResult<Reminder>> {
  return setReminderCompleted(input, false);
}

async function setReminderCompleted(
  input: { id: string },
  completed: boolean,
): Promise<ReminderActionResult<Reminder>> {
  const parsed = reminderIdInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, code: "invalid", error: "Invalid reminder id." };

  const auth = await getAuthContext();
  if (!auth) return { ok: false, code: "auth", error: SESSION_ERROR };

  const { data, error } = await auth.supabase
    .from("resource_reminders")
    .update({
      status: completed ? "completed" : "pending",
      completed_at: completed ? new Date().toISOString() : null,
    })
    .eq("id", parsed.data.id)
    .eq("user_id", auth.userId)
    .select(REMINDER_COLUMNS)
    .maybeSingle();

  if (error) {
    return { ok: false, code: "database_error", error: errorMessage(error, GENERIC_ERROR) };
  }
  if (!data) return { ok: false, code: "not_found", error: "This reminder no longer exists." };

  revalidateReminders((data as { resource_id: string }).resource_id);
  return { ok: true, data: mapReminderRow(data as never) };
}

export async function deleteReminderAction(input: { id: string }): Promise<ReminderActionResult> {
  const parsed = reminderIdInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, code: "invalid", error: "Invalid reminder id." };

  const auth = await getAuthContext();
  if (!auth) return { ok: false, code: "auth", error: SESSION_ERROR };

  const { data, error } = await auth.supabase
    .from("resource_reminders")
    .delete()
    .eq("id", parsed.data.id)
    .eq("user_id", auth.userId)
    .select("id, resource_id")
    .maybeSingle();

  if (error) {
    return { ok: false, code: "database_error", error: errorMessage(error, GENERIC_ERROR) };
  }
  if (!data) return { ok: false, code: "not_found", error: "This reminder no longer exists." };

  revalidateReminders((data as { resource_id: string }).resource_id);
  return { ok: true };
}
