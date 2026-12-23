"use server";

import { revalidatePath } from "next/cache";

import { AIError } from "@/lib/ai/errors";
import { checkRateLimit } from "@/lib/ai/rate-limit";
import {
  conversationIdSchema,
  renameConversationSchema,
  type RenameConversationInput,
} from "@/lib/ask/schemas";
import {
  deleteConversationForUser,
  loadConversationForUser,
  renameConversationForUser,
} from "@/lib/ask/repository";
import type { AskConversation } from "@/lib/ask/types";
import { createClient } from "@/lib/supabase/server";

const SESSION_ERROR = "Your session has ended. Sign in again and retry.";

type Supabase = Awaited<ReturnType<typeof createClient>>;

export interface AskActionResult<T = null> {
  ok: boolean;
  data?: T;
  error?: string;
}

async function getAuthContext(): Promise<{ supabase: Supabase; userId: string } | null> {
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

function actionError(error: unknown, fallback: string): AskActionResult<never> {
  if (error instanceof AIError) {
    return { ok: false, error: error.message };
  }
  return { ok: false, error: fallback };
}

/** Loads one of the signed-in user's conversations with its messages. */
export async function loadConversationAction(input: {
  conversationId: string;
}): Promise<AskActionResult<AskConversation>> {
  const parsed = conversationIdSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid conversation." };
  }
  const auth = await getAuthContext();
  if (!auth) return { ok: false, error: SESSION_ERROR };

  try {
    const conversation = await loadConversationForUser(
      auth.supabase,
      auth.userId,
      parsed.data.conversationId,
    );
    if (!conversation) return { ok: false, error: "That conversation was not found." };
    return { ok: true, data: conversation };
  } catch (error) {
    return actionError(error, "Could not load the conversation. Try again.");
  }
}

export async function renameConversationAction(
  input: RenameConversationInput,
): Promise<AskActionResult<{ conversationId: string; title: string }>> {
  const parsed = renameConversationSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Check the title." };
  }
  const auth = await getAuthContext();
  if (!auth) return { ok: false, error: SESSION_ERROR };

  if (!checkRateLimit(`ask:rename:${auth.userId}`, { limit: 20, windowMs: 60_000 }).allowed) {
    return { ok: false, error: "Too many changes. Wait a moment and try again." };
  }

  try {
    const updated = await renameConversationForUser(
      auth.supabase,
      auth.userId,
      parsed.data.conversationId,
      parsed.data.title,
    );
    if (!updated) return { ok: false, error: "That conversation was not found." };
    revalidatePath("/ask");
    return {
      ok: true,
      data: { conversationId: parsed.data.conversationId, title: parsed.data.title.trim() },
    };
  } catch (error) {
    return actionError(error, "Could not rename the conversation. Try again.");
  }
}

export async function deleteConversationAction(input: {
  conversationId: string;
}): Promise<AskActionResult<{ conversationId: string }>> {
  const parsed = conversationIdSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid conversation." };
  }
  const auth = await getAuthContext();
  if (!auth) return { ok: false, error: SESSION_ERROR };

  if (!checkRateLimit(`ask:delete:${auth.userId}`, { limit: 20, windowMs: 60_000 }).allowed) {
    return { ok: false, error: "Too many changes. Wait a moment and try again." };
  }

  try {
    const deleted = await deleteConversationForUser(
      auth.supabase,
      auth.userId,
      parsed.data.conversationId,
    );
    if (!deleted) return { ok: false, error: "That conversation was not found." };
    revalidatePath("/ask");
    return { ok: true, data: { conversationId: parsed.data.conversationId } };
  } catch (error) {
    return actionError(error, "Could not delete the conversation. Try again.");
  }
}
