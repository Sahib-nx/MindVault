"use server";

import { revalidatePath } from "next/cache";

import { AIError, toAIErrorInfo } from "@/lib/ai/errors";
import { checkRateLimit } from "@/lib/ai/rate-limit";
import {
  loadActiveEmbeddingContext,
  loadEmbeddingSettingsSummary,
} from "@/lib/embeddings/embedding-service";
import {
  processEmbeddingJobsForUser,
  type EmbeddingJobRunSummary,
} from "@/lib/embeddings/embedding-worker";
import { isMissingEmbeddingStorageError } from "@/lib/embeddings/status-utils";
import type { EmbeddingSettingsSummary } from "@/lib/embeddings/types";
import { createClient } from "@/lib/supabase/server";
import { searchInputSchema } from "@/features/search/schemas";
import { searchResourcesForUser } from "@/features/search/queries";
import type {
  SearchActionErrorCode,
  SearchActionResult,
  SearchInput,
  SearchResponse,
} from "@/features/search/types";

const SESSION_ERROR = "Your session has ended. Sign in again and retry.";
const SEARCH_ERROR = "Could not search your library. Try again.";
const PROCESS_RATE_LIMIT = { limit: 12, windowMs: 60_000 } as const;

type Supabase = Awaited<ReturnType<typeof createClient>>;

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

function mapSearchError(error: unknown): { code: SearchActionErrorCode; error: string } {
  if (error instanceof AIError) {
    switch (error.code) {
      case "unauthorized":
        return { code: "auth", error: SESSION_ERROR };
      case "rate_limited":
        return { code: "rate_limited", error: error.message };
      case "invalid_request":
        return { code: "invalid", error: error.message };
      case "database_error":
        return { code: "database_error", error: SEARCH_ERROR };
      default:
        return { code: "unknown_error", error: SEARCH_ERROR };
    }
  }
  if (isMissingEmbeddingStorageError(error as { code?: string | null; message?: string | null })) {
    return { code: "storage_not_ready", error: SEARCH_ERROR };
  }
  return { code: "unknown_error", error: SEARCH_ERROR };
}

/** Runs keyword, semantic or hybrid search for the signed-in user. */
export async function searchLibraryAction(
  input: SearchInput,
): Promise<SearchActionResult<SearchResponse>> {
  const parsed = searchInputSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      code: "invalid",
      error: parsed.error.issues[0]?.message ?? "Check the search and filters.",
    };
  }

  const auth = await getAuthContext();
  if (!auth) return { ok: false, code: "auth", error: SESSION_ERROR };

  try {
    const data = await searchResourcesForUser(parsed.data, { client: auth.supabase });
    return { ok: true, data };
  } catch (error) {
    return { ok: false, ...mapSearchError(error) };
  }
}

export interface EmbeddingActionData {
  summary: EmbeddingSettingsSummary;
  run: EmbeddingJobRunSummary;
  requeued?: number;
}

/**
 * Processes a small batch of queued embedding jobs for the signed-in user.
 * Job state is durable in Postgres; this is an explicit retry/progress action
 * on top of the best-effort post-save worker trigger.
 */
export async function processPendingEmbeddingsAction(): Promise<
  SearchActionResult<EmbeddingActionData>
> {
  const auth = await getAuthContext();
  if (!auth) return { ok: false, code: "auth", error: SESSION_ERROR };
  const { supabase, userId } = auth;

  const limit = checkRateLimit(`embeddings:process:${userId}`, PROCESS_RATE_LIMIT);
  if (!limit.allowed) {
    return {
      ok: false,
      code: "rate_limited",
      error: "Embedding processing was just requested. Wait a moment and try again.",
    };
  }

  try {
    const run = await processEmbeddingJobsForUser(userId, { limit: 5 });
    const summary = await loadEmbeddingSettingsSummary(userId, supabase);
    revalidatePath("/search");
    revalidatePath("/settings");
    return { ok: true, data: { summary, run } };
  } catch (error) {
    const info = toAIErrorInfo(error);
    if (info.code === "database_error") {
      return {
        ok: false,
        code: "database_error",
        error: "Could not process embeddings. Try again.",
      };
    }
    return { ok: false, code: "unknown_error", error: "Could not process embeddings. Try again." };
  }
}

/**
 * Re-queues failed embedding jobs for the signed-in user, then processes a
 * small batch with the user's own saved Gemini credential.
 */
export async function retryFailedEmbeddingsAction(): Promise<
  SearchActionResult<EmbeddingActionData>
> {
  const auth = await getAuthContext();
  if (!auth) return { ok: false, code: "auth", error: SESSION_ERROR };
  const { supabase, userId } = auth;

  const limit = checkRateLimit(`embeddings:process:${userId}`, PROCESS_RATE_LIMIT);
  if (!limit.allowed) {
    return {
      ok: false,
      code: "rate_limited",
      error: "Embedding processing was just requested. Wait a moment and try again.",
    };
  }

  try {
    const context = await loadActiveEmbeddingContext(userId, supabase);
    if (!context.config) {
      return {
        ok: false,
        code: "invalid",
        error: "Select an AI provider in Settings → AI Providers before retrying embeddings.",
      };
    }

    const { data, error } = await supabase.rpc("retry_failed_embedding_jobs_for_me", {
      p_provider: context.config.provider,
      p_model: context.config.model,
      p_embedding_version: context.config.embeddingVersion,
    });
    if (error) {
      if (isMissingEmbeddingStorageError(error)) {
        return {
          ok: false,
          code: "storage_not_ready",
          error:
            "Embedding storage is not set up yet. Apply the Phase 5 migration in Supabase and try again.",
        };
      }
      throw error;
    }

    const requeued = typeof data === "number" && Number.isFinite(data) ? Math.max(0, data) : 0;
    const run =
      requeued > 0
        ? await processEmbeddingJobsForUser(userId, { limit: 5 })
        : {
            claimed: 0,
            completed: 0,
            requeued: 0,
            retrying: 0,
            failed: 0,
            ignored: 0,
            errors: 0,
          };
    const summary = await loadEmbeddingSettingsSummary(userId, supabase);
    revalidatePath("/search");
    revalidatePath("/settings");
    return { ok: true, data: { summary, run, requeued } };
  } catch (error) {
    const info = toAIErrorInfo(error);
    if (info.code === "database_error") {
      return { ok: false, code: "database_error", error: "Could not retry embeddings. Try again." };
    }
    return { ok: false, code: "unknown_error", error: "Could not retry embeddings. Try again." };
  }
}
