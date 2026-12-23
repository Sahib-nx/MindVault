import { NextResponse } from "next/server";

import { AIError, toAIErrorInfo } from "@/lib/ai/errors";
import { askQuestionSchema } from "@/lib/ask/schemas";
import {
  appendMessageForUser,
  createConversationForUser,
  loadConversationForUser,
} from "@/lib/ask/repository";
import { titleFromQuestion } from "@/lib/ask/rag-core";
import type { AskAnswerPayload } from "@/lib/ask/types";
import { runAsk } from "@/features/ask/service";
import { createClient } from "@/lib/supabase/server";

export const runtime = "nodejs";

function errorResponse(status: number, code: string, error: string) {
  return NextResponse.json({ ok: false, code, error }, { status });
}

function statusForError(error: unknown): { status: number; code: string; message: string } {
  const info = toAIErrorInfo(error);
  switch (info.code) {
    case "unauthorized":
      return { status: 401, code: "auth", message: "Your session has ended. Sign in again." };
    case "rate_limited":
      return { status: 429, code: info.code, message: info.message };
    case "invalid_request":
      return { status: 400, code: "invalid", message: info.message };
    case "credential_missing":
      return { status: 400, code: info.code, message: info.message };
    case "timeout":
    case "provider_unavailable":
    case "malformed_response":
    case "invalid_api_key":
    case "insufficient_permissions":
    case "model_unavailable":
    case "unsupported_model":
      return { status: 502, code: info.code, message: info.message };
    default:
      return { status: 500, code: "unknown_error", message: info.message };
  }
}

/**
 * Ask MindVault endpoint.
 *
 * The browser sends only the question and an optional conversation id. The
 * server resolves the signed-in user, the active provider, that provider's
 * encrypted key and the provider-linked embedding space. No provider id,
 * model id, endpoint or key is accepted from the client.
 *
 * The client aborts the request with AbortController when the user presses
 * Stop. Generation is non-streaming: the answer arrives as one response.
 */
export async function POST(request: Request) {
  let supabase;
  try {
    supabase = await createClient();
  } catch {
    return errorResponse(500, "database_error", "Could not reach the database. Try again.");
  }

  let userId: string | undefined;
  try {
    const { data, error } = await supabase.auth.getClaims();
    userId = data?.claims?.sub;
    if (error || !userId) {
      return errorResponse(401, "auth", "Your session has ended. Sign in again.");
    }
  } catch {
    return errorResponse(401, "auth", "Your session has ended. Sign in again.");
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return errorResponse(400, "invalid", "Send a JSON body with a question.");
  }

  const parsed = askQuestionSchema.safeParse(body);
  if (!parsed.success) {
    return errorResponse(
      400,
      "invalid",
      parsed.error.issues[0]?.message ?? "Check the question and try again.",
    );
  }

  const question = parsed.data.question;

  let conversationId = parsed.data.conversationId ?? null;
  let conversationTitle = titleFromQuestion(question);

  try {
    // An existing conversation is only verified, never recreated. A new one is
    // created AFTER generation succeeds, so a failed first request leaves no
    // empty conversation in history.
    if (conversationId) {
      const existing = await loadConversationForUser(supabase, userId, conversationId);
      if (!existing) {
        return errorResponse(404, "not_found", "That conversation was not found.");
      }
      conversationTitle = existing.title;
    }

    const result = await runAsk(userId, question, supabase);

    let createdConversationId: string | null = null;
    if (!conversationId) {
      const created = await createConversationForUser(
        supabase,
        userId,
        conversationTitle,
        result.provider.provider,
        result.provider.modelId,
      );
      conversationId = created.id;
      conversationTitle = created.title;
      createdConversationId = created.id;
    }

    try {
      const userMessage = await appendMessageForUser(supabase, userId, conversationId, {
        role: "user",
        content: question,
        provider: result.provider.provider,
        model: result.provider.modelId,
        retrievalMode: result.retrieval.mode,
        citations: [],
      });

      const assistantMessage = await appendMessageForUser(supabase, userId, conversationId, {
        role: "assistant",
        content: result.answer,
        provider: result.provider.provider,
        model: result.provider.modelId,
        retrievalMode: result.retrieval.mode,
        citations: result.citations,
      });

      await supabase
        .from("ai_conversations")
        .update({
          provider: result.provider.provider,
          model: result.provider.modelId,
        })
        .eq("id", conversationId)
        .eq("user_id", userId);

      const payload: AskAnswerPayload = {
        conversationId,
        conversationTitle,
        message: assistantMessage,
        retrieval: result.retrieval,
        answeredWithoutModel: result.answeredWithoutModel,
        cited: result.cited,
      };

      // The user message is returned as the stored row so the UI can show the
      // exact persisted text (never a client-built id).
      return NextResponse.json({
        ok: true,
        data: payload,
        userMessage,
        provider: {
          id: result.provider.provider,
          displayName: result.provider.providerDisplayName,
          modelId: result.provider.modelId,
          modelDisplayName: result.provider.modelDisplayName,
        },
      });
    } catch (error) {
      // Cleanup only for a conversation created by this failed request; an
      // existing conversation keeps its earlier messages.
      if (createdConversationId) {
        try {
          await supabase
            .from("ai_conversations")
            .delete()
            .eq("id", createdConversationId)
            .eq("user_id", userId);
        } catch {
          // Best effort; the history entry can be deleted by the user.
        }
      }
      throw error;
    }
  } catch (error) {
    const mapped = statusForError(error);
    if (error instanceof AIError && error.code === "database_error") {
      return errorResponse(mapped.status, mapped.code, mapped.message);
    }
    return errorResponse(mapped.status, mapped.code, mapped.message);
  }
}
