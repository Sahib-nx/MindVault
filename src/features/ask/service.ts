import "server-only";

import { generateTextForUser } from "@/lib/ai/ai-service";
import { AIError } from "@/lib/ai/errors";
import { listCredentialMetadataForUser } from "@/lib/ai/credential-service";
import type { AIProviderId } from "@/lib/ai/types";
import { answerAskQuestion, type AskAnswerResult } from "@/lib/ask/answer-core";
import { loadAISettingsSummary } from "@/features/settings/ai-settings";
import { createDefaultSearchFilters } from "@/features/search/params";
import { searchResourcesForUser } from "@/features/search/queries";
import { loadEmbeddingSettingsSummary } from "@/lib/embeddings/embedding-service";
import { createClient } from "@/lib/supabase/server";

type Supabase = Awaited<ReturnType<typeof createClient>>;

export interface AskProviderContext {
  provider: AIProviderId;
  providerDisplayName: string;
  modelId: string;
  modelDisplayName: string;
}

export interface AskRunResult extends AskAnswerResult {
  provider: AskProviderContext;
}

/**
 * Resolves the active provider/model for Ask from the same settings that drive
 * embeddings. Throws safe, actionable errors when the provider or its key is
 * missing; never falls back to another provider.
 */
export async function resolveAskProviderContext(
  userId: string,
  supabase: Supabase,
): Promise<AskProviderContext> {
  const summary = await loadAISettingsSummary(userId, supabase);

  if (!summary.activeProvider) {
    throw new AIError("invalid_request", {
      message: "Select an AI provider in Settings → AI Providers before asking a question.",
    });
  }

  const providerSummary = summary.providers.find((item) => item.id === summary.activeProvider);
  if (!providerSummary?.configured) {
    throw new AIError("credential_missing", {
      message: `No ${providerSummary?.displayName ?? "provider"} API key is saved. Add one in Settings → AI Providers to use Ask MindVault.`,
      providerId: summary.activeProvider,
    });
  }

  const modelId = summary.selectedModelId ?? providerSummary.defaultModelId;
  const modelSummary =
    providerSummary.models.find((model) => model.id === modelId) ?? providerSummary.models[0];

  return {
    provider: summary.activeProvider,
    providerDisplayName: providerSummary.displayName,
    modelId: modelSummary?.id ?? providerSummary.defaultModelId,
    modelDisplayName: modelSummary?.displayName ?? providerSummary.defaultModelId,
  };
}

/**
 * Full server-side Ask run for the signed-in user.
 *
 * - Retrieval reuses the Phase 5 hybrid search (semantic + keyword) with the
 *   active provider's embedding space, and degrades to keyword with a notice.
 * - Generation uses the active provider's answer model and the user's own key.
 * - Citations are built from the resources actually retrieved, never invented.
 */
export async function runAsk(
  userId: string,
  question: string,
  existingClient?: Supabase,
): Promise<AskRunResult> {
  const supabase = existingClient ?? (await createClient());
  const provider = await resolveAskProviderContext(userId, supabase);

  const embeddingSummary = await loadEmbeddingSettingsSummary(userId, supabase);

  const result = await answerAskQuestion(
    {
      retrieve: async (query) => {
        const response = await searchResourcesForUser(
          {
            query,
            mode: "hybrid",
            filters: createDefaultSearchFilters(),
            offset: 0,
            limit: 12,
          },
          { client: supabase, embeddingSummary },
        );
        return {
          resources: response.resources,
          appliedMode: response.appliedMode,
          notice: response.notice?.message ?? null,
        };
      },
      generate: async ({ provider: providerId, modelId, prompt, systemInstruction }) => {
        const generated = await generateTextForUser(userId, providerId, {
          modelId,
          prompt,
          systemInstruction,
          maxOutputTokens: 1200,
        });
        return generated.text;
      },
    },
    { provider: provider.provider, modelId: provider.modelId, question },
  );

  return { ...result, provider };
}

/** Metadata-only key check used by the Ask page header. */
export async function hasCredentialForProvider(
  userId: string,
  provider: AIProviderId,
): Promise<boolean> {
  try {
    const metadata = await listCredentialMetadataForUser(userId);
    return metadata.storageReady && metadata.credentials.some((row) => row.provider === provider);
  } catch {
    return false;
  }
}
