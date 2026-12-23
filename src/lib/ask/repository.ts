import "server-only";

import { AIError } from "@/lib/ai/errors";
import { isAIProviderId } from "@/lib/ai/registry";
import type { AIProviderId } from "@/lib/ai/types";
import type {
  AskCitation,
  AskConversation,
  AskConversationSummary,
  AskMessage,
} from "@/lib/ask/types";
import { isMissingEmbeddingStorageError } from "@/lib/embeddings/status-utils";
import type { createClient } from "@/lib/supabase/server";

type Supabase = Awaited<ReturnType<typeof createClient>>;

const MAX_TITLE_LENGTH = 120;
const MAX_CONTENT_LENGTH = 20_000;
const MAX_CITATIONS = 24;

interface ConversationRow {
  id?: unknown;
  title?: unknown;
  provider?: unknown;
  model?: unknown;
  updated_at?: unknown;
}

interface MessageRow {
  id?: unknown;
  conversation_id?: unknown;
  role?: unknown;
  content?: unknown;
  provider?: unknown;
  model?: unknown;
  retrieval_mode?: unknown;
  citations?: unknown;
  created_at?: unknown;
}

function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function asProvider(value: unknown): AIProviderId | null {
  return isAIProviderId(value) ? value : null;
}

function asRetrievalMode(value: unknown): AskMessage["retrievalMode"] {
  return value === "hybrid" || value === "semantic" || value === "keyword" ? value : null;
}

function parseCitations(value: unknown): AskCitation[] {
  if (!Array.isArray(value)) return [];
  const citations: AskCitation[] = [];
  for (const raw of value.slice(0, MAX_CITATIONS)) {
    if (typeof raw !== "object" || raw === null) continue;
    const item = raw as Record<string, unknown>;
    const resourceId = asString(item.resourceId);
    const title = asString(item.title);
    const href = asString(item.href);
    if (!resourceId || !title || !href.startsWith("/resources/")) continue;
    const url = asString(item.url);
    citations.push({
      resourceId,
      title,
      url: /^https?:\/\//i.test(url) ? url : "",
      href,
      type: asString(item.type),
      platform: asString(item.platform),
      // Stored rows always carry the flag; anything older is treated as cited
      // so a real citation is never silently demoted.
      cited: item.cited !== false,
    });
  }
  return citations;
}

function parseConversation(row: ConversationRow): AskConversationSummary | null {
  const id = asString(row.id);
  if (!id) return null;
  const title = asString(row.title).slice(0, MAX_TITLE_LENGTH) || "New conversation";
  return {
    id,
    title,
    updatedAt: asString(row.updated_at) || new Date(0).toISOString(),
    provider: asProvider(row.provider),
    model: asString(row.model) || null,
  };
}

function parseMessage(row: MessageRow): AskMessage | null {
  const id = asString(row.id);
  const role = row.role === "user" || row.role === "assistant" ? row.role : null;
  const content = asString(row.content);
  if (!id || !role || !content) return null;
  return {
    id,
    role,
    content,
    citations: role === "assistant" ? parseCitations(row.citations) : [],
    provider: asProvider(row.provider),
    model: asString(row.model) || null,
    retrievalMode: asRetrievalMode(row.retrieval_mode),
    createdAt: asString(row.created_at) || new Date(0).toISOString(),
  };
}

function missingStorage(error: { code?: string | null; message?: string | null } | null): boolean {
  return Boolean(error && isMissingEmbeddingStorageError(error));
}

/** Lists the signed-in user's conversations, newest first. RLS enforces ownership. */
export async function listConversationsForUser(
  supabase: Supabase,
  userId: string,
  limit = 30,
): Promise<AskConversationSummary[]> {
  const { data, error } = await supabase
    .from("ai_conversations")
    .select("id, title, provider, model, updated_at")
    .eq("user_id", userId)
    .order("updated_at", { ascending: false })
    .limit(limit);

  if (error) {
    if (missingStorage(error)) return [];
    throw new AIError("database_error", { message: "Could not load conversations. Try again." });
  }
  const rows = Array.isArray(data) ? (data as ConversationRow[]) : [];
  return rows.map(parseConversation).filter((row): row is AskConversationSummary => Boolean(row));
}

export async function loadConversationForUser(
  supabase: Supabase,
  userId: string,
  conversationId: string,
): Promise<AskConversation | null> {
  const { data: conversation, error } = await supabase
    .from("ai_conversations")
    .select("id, title, provider, model, updated_at")
    .eq("id", conversationId)
    .eq("user_id", userId)
    .maybeSingle();

  if (error) {
    if (missingStorage(error)) return null;
    throw new AIError("database_error", { message: "Could not load the conversation. Try again." });
  }
  if (!conversation) return null;
  const parsed = parseConversation(conversation as ConversationRow);
  if (!parsed) return null;

  const { data: messages, error: messagesError } = await supabase
    .from("ai_messages")
    .select(
      "id, conversation_id, role, content, provider, model, retrieval_mode, citations, created_at",
    )
    .eq("conversation_id", conversationId)
    .eq("user_id", userId)
    .order("created_at", { ascending: true })
    .limit(200);

  if (messagesError) {
    if (missingStorage(messagesError)) return { id: parsed.id, title: parsed.title, messages: [] };
    throw new AIError("database_error", { message: "Could not load the conversation. Try again." });
  }
  const rows = Array.isArray(messages) ? (messages as MessageRow[]) : [];
  return {
    id: parsed.id,
    title: parsed.title,
    messages: rows.map(parseMessage).filter((row): row is AskMessage => Boolean(row)),
  };
}

export async function createConversationForUser(
  supabase: Supabase,
  userId: string,
  title: string,
  provider: AIProviderId | null,
  model: string | null,
): Promise<AskConversationSummary> {
  const safeTitle = title.trim().slice(0, MAX_TITLE_LENGTH) || "New conversation";
  const { data, error } = await supabase
    .from("ai_conversations")
    .insert({ user_id: userId, title: safeTitle, provider, model })
    .select("id, title, provider, model, updated_at")
    .single();

  if (error || !data) {
    throw new AIError("database_error", {
      message: "Could not start a new conversation. Apply the Phase 6 migration and try again.",
    });
  }
  const parsed = parseConversation(data as ConversationRow);
  if (!parsed) {
    throw new AIError("database_error", { message: "Could not start a new conversation." });
  }
  return parsed;
}

export async function renameConversationForUser(
  supabase: Supabase,
  userId: string,
  conversationId: string,
  title: string,
): Promise<boolean> {
  const safeTitle = title.trim().slice(0, MAX_TITLE_LENGTH);
  if (!safeTitle) return false;
  const { data, error } = await supabase
    .from("ai_conversations")
    .update({ title: safeTitle })
    .eq("id", conversationId)
    .eq("user_id", userId)
    .select("id")
    .maybeSingle();
  if (error) {
    throw new AIError("database_error", {
      message: "Could not rename the conversation. Try again.",
    });
  }
  return Boolean(data);
}

export async function deleteConversationForUser(
  supabase: Supabase,
  userId: string,
  conversationId: string,
): Promise<boolean> {
  const { data, error } = await supabase
    .from("ai_conversations")
    .delete()
    .eq("id", conversationId)
    .eq("user_id", userId)
    .select("id")
    .maybeSingle();
  if (error) {
    throw new AIError("database_error", {
      message: "Could not delete the conversation. Try again.",
    });
  }
  return Boolean(data);
}

export async function appendMessageForUser(
  supabase: Supabase,
  userId: string,
  conversationId: string,
  message: {
    role: "user" | "assistant";
    content: string;
    provider: AIProviderId | null;
    model: string | null;
    retrievalMode: AskMessage["retrievalMode"];
    citations: AskCitation[];
  },
): Promise<AskMessage> {
  const content = message.content.trim().slice(0, MAX_CONTENT_LENGTH);
  if (!content) {
    throw new AIError("invalid_request", { message: "Enter a question first." });
  }
  const { data, error } = await supabase
    .from("ai_messages")
    .insert({
      conversation_id: conversationId,
      user_id: userId,
      role: message.role,
      content,
      provider: message.provider,
      model: message.model,
      retrieval_mode: message.retrievalMode,
      citations: message.citations.slice(0, MAX_CITATIONS),
    })
    .select(
      "id, conversation_id, role, content, provider, model, retrieval_mode, citations, created_at",
    )
    .single();

  if (error || !data) {
    throw new AIError("database_error", { message: "Could not save the message. Try again." });
  }
  const parsed = parseMessage(data as MessageRow);
  if (!parsed) {
    throw new AIError("database_error", { message: "Could not save the message. Try again." });
  }

  await supabase
    .from("ai_conversations")
    .update({ last_message_at: new Date().toISOString() })
    .eq("id", conversationId)
    .eq("user_id", userId);

  return parsed;
}
