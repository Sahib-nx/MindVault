"use server";

import { revalidatePath } from "next/cache";

import {
  createNoteInputSchema,
  deleteNoteInputSchema,
  noteIdSchema,
  noteListInputSchema,
  pinNoteInputSchema,
  updateNoteInputSchema,
  type CreateNoteInput,
  type NoteListInput,
  type UpdateNoteInput,
} from "@/features/notes/schemas";
import { listNotes, mapNoteRow, type Note } from "@/features/notes/queries";
import { createClient } from "@/lib/supabase/server";

export interface NoteActionResult<T = null> {
  ok: boolean;
  data?: T;
  error?: string;
  code?: "auth" | "invalid" | "not_found" | "conflict" | "forbidden" | "database_error";
}

const NOTE_COLUMNS =
  "id, title, content, resource_id, collection_id, is_pinned, created_at, updated_at, resources(title)";

const SESSION_ERROR = "Your session has ended. Sign in again.";
const GENERIC_ERROR = "Could not save the note. Try again.";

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
  if (code === "42501") return "You can only link resources and collections from your own library.";
  if (code === "23503") return "That resource or collection is no longer in your library.";
  if (code === "42P01" || code === "PGRST205") {
    return "Notes are not set up yet. Apply the Phase 7 migration in Supabase and try again.";
  }
  return fallback;
}

function revalidateNotes() {
  revalidatePath("/notes", "layout");
  revalidatePath("/rediscover");
}

export async function createNoteAction(input: CreateNoteInput): Promise<NoteActionResult<Note>> {
  const parsed = createNoteInputSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, code: "invalid", error: parsed.error.issues[0]?.message };
  }
  const auth = await getAuthContext();
  if (!auth) return { ok: false, code: "auth", error: SESSION_ERROR };

  const title = parsed.data.title?.trim() || "Untitled note";
  const content = parsed.data.content ?? "";

  const { data, error } = await auth.supabase
    .from("notes")
    .insert({
      user_id: auth.userId,
      title,
      content,
      resource_id: parsed.data.resourceId ?? null,
      collection_id: parsed.data.collectionId ?? null,
    })
    .select(NOTE_COLUMNS)
    .single();

  if (error || !data) {
    return { ok: false, code: "database_error", error: errorMessage(error, GENERIC_ERROR) };
  }

  revalidateNotes();
  return { ok: true, data: mapNoteRow(data as never) };
}

export async function updateNoteAction(input: UpdateNoteInput): Promise<NoteActionResult<Note>> {
  const parsed = updateNoteInputSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, code: "invalid", error: parsed.error.issues[0]?.message };
  }
  const auth = await getAuthContext();
  if (!auth) return { ok: false, code: "auth", error: SESSION_ERROR };

  const title = parsed.data.title.trim() || "Untitled note";
  const update: Record<string, unknown> = {
    title,
    content: parsed.data.content,
  };
  if (parsed.data.resourceId !== undefined) update.resource_id = parsed.data.resourceId;
  if (parsed.data.collectionId !== undefined) update.collection_id = parsed.data.collectionId;

  let query = auth.supabase
    .from("notes")
    .update(update)
    .eq("id", parsed.data.id)
    .eq("user_id", auth.userId);

  // Optimistic concurrency: only write when nobody else changed the row.
  if (parsed.data.baseUpdatedAt) {
    query = query.eq("updated_at", parsed.data.baseUpdatedAt);
  }

  const { data, error } = await query.select(NOTE_COLUMNS).maybeSingle();

  if (error) {
    return { ok: false, code: "database_error", error: errorMessage(error, GENERIC_ERROR) };
  }

  if (!data) {
    const { data: existing } = await auth.supabase
      .from("notes")
      .select(NOTE_COLUMNS)
      .eq("id", parsed.data.id)
      .eq("user_id", auth.userId)
      .maybeSingle();

    if (!existing) {
      return { ok: false, code: "not_found", error: "This note no longer exists." };
    }
    return {
      ok: false,
      code: "conflict",
      error: "This note was changed in another place. Reload it before saving again.",
      data: mapNoteRow(existing as never),
    };
  }

  revalidateNotes();
  return { ok: true, data: mapNoteRow(data as never) };
}

export async function deleteNoteAction(input: { id: string }): Promise<NoteActionResult> {
  const parsed = deleteNoteInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, code: "invalid", error: "Invalid note id." };

  const auth = await getAuthContext();
  if (!auth) return { ok: false, code: "auth", error: SESSION_ERROR };

  const { data, error } = await auth.supabase
    .from("notes")
    .delete()
    .eq("id", parsed.data.id)
    .eq("user_id", auth.userId)
    .select("id")
    .maybeSingle();

  if (error) {
    return { ok: false, code: "database_error", error: errorMessage(error, GENERIC_ERROR) };
  }
  if (!data) return { ok: false, code: "not_found", error: "This note no longer exists." };

  revalidateNotes();
  return { ok: true };
}

export async function setNotePinnedAction(input: {
  id: string;
  pinned: boolean;
}): Promise<NoteActionResult<Note>> {
  const parsed = pinNoteInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, code: "invalid", error: "Invalid note id." };

  const auth = await getAuthContext();
  if (!auth) return { ok: false, code: "auth", error: SESSION_ERROR };

  const { data, error } = await auth.supabase
    .from("notes")
    .update({ is_pinned: parsed.data.pinned })
    .eq("id", parsed.data.id)
    .eq("user_id", auth.userId)
    .select(NOTE_COLUMNS)
    .maybeSingle();

  if (error) {
    return { ok: false, code: "database_error", error: errorMessage(error, GENERIC_ERROR) };
  }
  if (!data) return { ok: false, code: "not_found", error: "This note no longer exists." };

  revalidateNotes();
  return { ok: true, data: mapNoteRow(data as never) };
}

export async function listNotesAction(
  input: NoteListInput,
): Promise<NoteActionResult<{ notes: Note[]; total: number }>> {
  const parsed = noteListInputSchema.safeParse(input ?? {});
  if (!parsed.success) {
    return { ok: false, code: "invalid", error: "Check the search and filters." };
  }
  const auth = await getAuthContext();
  if (!auth) return { ok: false, code: "auth", error: SESSION_ERROR };

  try {
    const result = await listNotes(
      {
        q: parsed.data.q,
        sort: parsed.data.sort,
        resourceId: parsed.data.resourceId,
        collectionId: parsed.data.collectionId,
      },
      parsed.data.offset ?? 0,
      parsed.data.limit ?? 20,
    );
    return { ok: true, data: result };
  } catch {
    return { ok: false, code: "database_error", error: GENERIC_ERROR };
  }
}

export async function loadNoteAction(input: { id: string }): Promise<NoteActionResult<Note>> {
  const parsed = noteIdSchema.safeParse(input?.id);
  if (!parsed.success) return { ok: false, code: "invalid", error: "Invalid note id." };
  const auth = await getAuthContext();
  if (!auth) return { ok: false, code: "auth", error: SESSION_ERROR };

  const { data, error } = await auth.supabase
    .from("notes")
    .select(NOTE_COLUMNS)
    .eq("id", parsed.data)
    .eq("user_id", auth.userId)
    .maybeSingle();

  if (error) {
    return { ok: false, code: "database_error", error: errorMessage(error, GENERIC_ERROR) };
  }
  if (!data) return { ok: false, code: "not_found", error: "This note no longer exists." };
  return { ok: true, data: mapNoteRow(data as never) };
}
