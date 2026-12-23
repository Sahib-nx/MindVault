"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";

import { testProviderConnectionForUser } from "@/lib/ai/ai-service";
import { removeCredentialForUser, saveCredentialForUser } from "@/lib/ai/credential-service";
import { isMissingStorageError } from "@/lib/ai/credential-vault";
import { AIError, toAIErrorInfo } from "@/lib/ai/errors";
import { checkRateLimit } from "@/lib/ai/rate-limit";
import { resolvePreferredModelForProvider } from "@/lib/ai/settings-summary";
import {
  providerActionInputSchema,
  saveAiCredentialInputSchema,
  setActiveProviderInputSchema,
  setPreferredModelInputSchema,
  testAiCredentialInputSchema,
  type ProviderActionInput,
  type SaveAiCredentialInput,
  type SetActiveProviderInput,
  type SetPreferredModelInput,
  type TestAiCredentialInput,
} from "@/lib/ai/schemas";
import type {
  AIConnectionTestData,
  AIActionResult,
  AIProviderId,
  AISettingsSummary,
} from "@/lib/ai/types";
import { withActiveEmbeddingConfig } from "@/lib/embeddings/settings";
import { processEmbeddingJobsForUser } from "@/lib/embeddings/embedding-worker";
import { processEnrichmentJobsForUser } from "@/lib/enrichment/enrichment-worker";
import { loadAISettingsSummary } from "@/features/settings/ai-settings";
import { createClient } from "@/lib/supabase/server";

type Supabase = Awaited<ReturnType<typeof createClient>>;

const SESSION_ERROR = "Your session has ended. Sign in again and retry.";
const RATE_LIMIT_ERROR = "Too many AI settings changes. Wait a minute and try again.";
const MIGRATION_ERROR =
  "AI settings storage is not set up yet. Apply the Phase 4 migration in Supabase and try again.";

export interface AITestActionResult {
  ok: boolean;
  error?: string;
  code?: AIActionResult["code"];
  data?: {
    summary: AISettingsSummary;
    test: AIConnectionTestData | null;
  };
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

function authError<T>(): AIActionResult<T> {
  return { ok: false, code: "auth", error: SESSION_ERROR };
}

function isRateLimited(userId: string, scope: string, limit: number): boolean {
  return !checkRateLimit(`ai-settings:${scope}:${userId}`, { limit, windowMs: 60_000 }).allowed;
}

function invalidError<T>(message: string | undefined): AIActionResult<T> {
  return { ok: false, code: "invalid", error: message ?? "Check the form and try again." };
}

function errorFromUnknown<T>(error: unknown): AIActionResult<T> {
  if (error instanceof AIError) {
    return { ok: false, code: error.code, error: error.message };
  }
  if (isMissingStorageError(error as { code?: string | null; message?: string | null })) {
    return { ok: false, code: "database_error", error: MIGRATION_ERROR };
  }
  return { ok: false, code: "database_error", error: "Could not save AI settings. Try again." };
}

async function writeUserAISettings(
  supabase: Supabase,
  userId: string,
  values: { preferred_ai_provider: AIProviderId | null; preferred_ai_model: string | null },
): Promise<void> {
  const { data, error } = await supabase
    .from("user_settings")
    .update(values)
    .eq("user_id", userId)
    .select("user_id")
    .maybeSingle();

  if (error) throw error;
  if (data) return;

  const { error: insertError } = await supabase.from("user_settings").insert({
    user_id: userId,
    ...values,
  });
  if (insertError) throw insertError;
}

/**
 * After a provider key is saved, re-queue failed embedding jobs FOR THAT
 * PROVIDER and process a small batch in the background. The embedding space
 * always belongs to the provider whose key was just saved.
 */
async function refreshEmbeddingsAfterCredentialSave(
  supabase: Supabase,
  userId: string,
  provider: AIProviderId,
): Promise<void> {
  try {
    // Re-queue failed jobs using the request-scoped user client while the
    // request is still active. This is a fast database update only.
    await withActiveEmbeddingConfig(provider, (config) =>
      supabase.rpc("retry_failed_embedding_jobs_for_me", {
        p_provider: config.provider,
        p_model: config.model,
        p_embedding_version: config.embeddingVersion,
      }),
    );
  } catch {
    // Phase 5 migration may not be applied yet; jobs are best effort here.
  }
  scheduleEmbeddingProcessing(userId);
}

/** Runs a best-effort embedding batch after the response is sent. */
function scheduleEmbeddingProcessing(userId: string): void {
  try {
    after(async () => {
      try {
        await processEmbeddingJobsForUser(userId, { limit: 5 });
      } catch {
        // Durable jobs remain queued for the next run or manual retry.
      }
    });
  } catch {
    // Outside a request scope; durable jobs remain queued.
  }
}

/** Runs a best-effort AI organization batch after the response is sent. */
function scheduleEnrichmentProcessing(userId: string): void {
  try {
    after(async () => {
      try {
        await processEnrichmentJobsForUser(userId, { limit: 3 });
      } catch {
        // Durable jobs remain queued for the next run or manual retry.
      }
    });
  } catch {
    // Outside a request scope; durable jobs remain queued.
  }
}

/**
 * Re-evaluates durable enrichment work after the active provider or its
 * credential changes. The authenticated RPC uses the user's verified session:
 * it queues waiting resources when a key exists and marks unfinished resources
 * as waiting_for_ai when the active provider has no key. No provider is ever
 * called synchronously here.
 */
async function refreshEnrichmentAfterAiSettingsChange(
  supabase: Supabase,
  userId: string,
): Promise<void> {
  try {
    const { error } = await supabase.rpc("enqueue_my_enrichment_jobs");
    if (error) throw error;
  } catch {
    // Missing Phase 9 migration: settings still save; enrichment retries later.
  }
  scheduleEnrichmentProcessing(userId);
}

/**
 * Provider switch: queue re-embedding of this user's resources in the new
 * provider's embedding space, then process a small batch. Old-provider vectors
 * are left untouched and are excluded from the new space by provider/model
 * filters, so nothing is lost and no vectors are mixed.
 */
async function refreshEmbeddingsAfterProviderSwitch(
  supabase: Supabase,
  userId: string,
  previousProvider: unknown,
  nextProvider: AIProviderId | null,
): Promise<void> {
  if (!nextProvider || previousProvider === nextProvider) return;
  try {
    await withActiveEmbeddingConfig(nextProvider, async (config) => {
      const { error } = await supabase.rpc("enqueue_my_embedding_jobs", {
        p_provider: config.provider,
        p_model: config.model,
        p_embedding_version: config.embeddingVersion,
        p_dimensions: config.dimensions,
      });
      if (error) throw error;
    });
  } catch {
    // Missing Phase 6 migration: the switch still works, embeddings re-queue on
    // the next resource change or from Settings → Process pending.
  }
  scheduleEmbeddingProcessing(userId);
}

// ---------------------------------------------------------------------------
// Credentials
// ---------------------------------------------------------------------------

export async function saveAiCredentialAction(
  input: SaveAiCredentialInput,
): Promise<AIActionResult<AISettingsSummary>> {
  const parsed = saveAiCredentialInputSchema.safeParse(input);
  if (!parsed.success) {
    return invalidError(parsed.error.issues[0]?.message);
  }

  const auth = await getAuthContext();
  if (!auth) return authError();
  const { supabase, userId } = auth;

  if (isRateLimited(userId, "save", 10)) {
    return { ok: false, code: "rate_limited", error: RATE_LIMIT_ERROR };
  }

  try {
    // Encrypts before writing; the plaintext key is never returned or logged.
    await saveCredentialForUser(userId, parsed.data.provider, parsed.data.apiKey);
    await refreshEmbeddingsAfterCredentialSave(supabase, userId, parsed.data.provider);
    await refreshEnrichmentAfterAiSettingsChange(supabase, userId);
    revalidatePath("/settings");
    const summary = await loadAISettingsSummary(userId, supabase);
    return { ok: true, data: summary };
  } catch (error) {
    return errorFromUnknown(error);
  }
}

export async function removeAiCredentialAction(
  input: ProviderActionInput,
): Promise<AIActionResult<AISettingsSummary>> {
  const parsed = providerActionInputSchema.safeParse(input);
  if (!parsed.success) {
    return invalidError(parsed.error.issues[0]?.message);
  }

  const auth = await getAuthContext();
  if (!auth) return authError();
  const { supabase, userId } = auth;

  if (isRateLimited(userId, "remove", 20)) {
    return { ok: false, code: "rate_limited", error: RATE_LIMIT_ERROR };
  }

  try {
    await removeCredentialForUser(userId, parsed.data.provider);
    await refreshEnrichmentAfterAiSettingsChange(supabase, userId);
    revalidatePath("/settings");
    const summary = await loadAISettingsSummary(userId, supabase);
    return { ok: true, data: summary };
  } catch (error) {
    return errorFromUnknown(error);
  }
}

export async function testAiCredentialAction(
  input: TestAiCredentialInput,
): Promise<AITestActionResult> {
  const parsed = testAiCredentialInputSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, code: "invalid", error: parsed.error.issues[0]?.message };
  }

  const auth = await getAuthContext();
  if (!auth) return { ok: false, code: "auth", error: SESSION_ERROR };
  const { supabase, userId } = auth;

  try {
    const test = await testProviderConnectionForUser(
      userId,
      parsed.data.provider,
      parsed.data.modelId,
    );
    revalidatePath("/settings");
    const summary = await loadAISettingsSummary(userId, supabase);
    return { ok: true, data: { summary, test } };
  } catch (error) {
    const info = toAIErrorInfo(error);
    let summary: AISettingsSummary | undefined;
    try {
      summary = await loadAISettingsSummary(userId, supabase);
      revalidatePath("/settings");
    } catch {
      summary = undefined;
    }
    return {
      ok: false,
      code: info.code,
      error: info.message,
      ...(summary ? { data: { summary, test: null } } : {}),
    };
  }
}

// ---------------------------------------------------------------------------
// Preferences
// ---------------------------------------------------------------------------

export async function setActiveAiProviderAction(
  input: SetActiveProviderInput,
): Promise<AIActionResult<AISettingsSummary>> {
  const parsed = setActiveProviderInputSchema.safeParse(input);
  if (!parsed.success) {
    return invalidError(parsed.error.issues[0]?.message);
  }

  const auth = await getAuthContext();
  if (!auth) return authError();
  const { supabase, userId } = auth;

  if (isRateLimited(userId, "preferences", 30)) {
    return { ok: false, code: "rate_limited", error: RATE_LIMIT_ERROR };
  }

  const provider = parsed.data.provider;
  let currentProvider: unknown = null;
  let currentModel: unknown = null;

  if (provider) {
    try {
      const { data, error } = await supabase
        .from("user_settings")
        .select("preferred_ai_provider, preferred_ai_model")
        .eq("user_id", userId)
        .maybeSingle();
      if (!error && data) {
        const row = data as {
          preferred_ai_provider?: unknown;
          preferred_ai_model?: unknown;
        };
        currentProvider = row.preferred_ai_provider ?? null;
        currentModel = row.preferred_ai_model ?? null;
      }
    } catch {
      // Fall back to the provider's default model.
    }
  }

  const modelId = resolvePreferredModelForProvider({
    currentProvider,
    currentModel,
    nextProvider: provider,
  });

  try {
    await writeUserAISettings(supabase, userId, {
      preferred_ai_provider: provider,
      preferred_ai_model: modelId,
    });
    await refreshEmbeddingsAfterProviderSwitch(supabase, userId, currentProvider, provider);
    await refreshEnrichmentAfterAiSettingsChange(supabase, userId);
    revalidatePath("/settings");
    revalidatePath("/ask");
    revalidatePath("/search");
    const summary = await loadAISettingsSummary(userId, supabase);
    return { ok: true, data: summary };
  } catch (error) {
    return errorFromUnknown(error);
  }
}

export async function setPreferredAiModelAction(
  input: SetPreferredModelInput,
): Promise<AIActionResult<AISettingsSummary>> {
  const parsed = setPreferredModelInputSchema.safeParse(input);
  if (!parsed.success) {
    return invalidError(parsed.error.issues[0]?.message);
  }

  const auth = await getAuthContext();
  if (!auth) return authError();
  const { supabase, userId } = auth;

  if (isRateLimited(userId, "preferences", 30)) {
    return { ok: false, code: "rate_limited", error: RATE_LIMIT_ERROR };
  }

  try {
    await writeUserAISettings(supabase, userId, {
      preferred_ai_provider: parsed.data.provider,
      preferred_ai_model: parsed.data.modelId,
    });
    revalidatePath("/settings");
    const summary = await loadAISettingsSummary(userId, supabase);
    return { ok: true, data: summary };
  } catch (error) {
    return errorFromUnknown(error);
  }
}
