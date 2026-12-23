import "server-only";

import { generateTextForUser } from "@/lib/ai/ai-service";
import { listCredentialMetadataForUser } from "@/lib/ai/credential-service";
import { isEncryptionKeyConfigured } from "@/lib/ai/encryption";
import { isAIProviderId } from "@/lib/ai/registry";
import type { AIProviderId } from "@/lib/ai/types";
import { extractUrlMetadata } from "@/lib/capture/extractor";
import { fetchYouTubeOEmbedMetadata } from "@/lib/capture/youtube-oembed";
import { loadActiveEmbeddingContext } from "@/lib/embeddings/embedding-service";
import { createEnrichmentJobClient } from "@/lib/enrichment/enrichment-job-client";
import {
  emptyEnrichmentRunSummary,
  processEnrichmentJobs,
  type EnrichmentJobRunSummary,
} from "@/lib/enrichment/enrichment-worker-core";
import { ENRICHMENT_WORKER_BATCH_LIMIT } from "@/lib/enrichment/registry";

export type { EnrichmentJobRunSummary } from "@/lib/enrichment/enrichment-worker-core";

function createGenerateFn() {
  return async ({
    userId: jobUserId,
    provider,
    modelId,
    systemInstruction,
    prompt,
    maxOutputTokens,
  }: {
    userId: string;
    provider: AIProviderId;
    modelId: string;
    systemInstruction: string;
    prompt: string;
    maxOutputTokens: number;
  }) => {
    const result = await generateTextForUser(jobUserId, provider, {
      modelId,
      systemInstruction,
      prompt,
      maxOutputTokens,
    });
    return { text: result.text };
  };
}

/**
 * Processes queued enrichment jobs for one verified user (`after()` fast path).
 */
export async function processEnrichmentJobsForUser(
  userId: string,
  options: { limit?: number } = {},
): Promise<EnrichmentJobRunSummary> {
  if (typeof userId !== "string" || !userId.trim()) {
    return emptyEnrichmentRunSummary();
  }
  const ownerId = userId.trim();

  if (!isEncryptionKeyConfigured()) {
    return emptyEnrichmentRunSummary();
  }

  let activeProvider: AIProviderId | null = null;
  try {
    const context = await loadActiveEmbeddingContext(ownerId);
    activeProvider = context.provider && isAIProviderId(context.provider) ? context.provider : null;
  } catch {
    activeProvider = null;
  }
  if (!activeProvider) return emptyEnrichmentRunSummary();

  try {
    const metadata = await listCredentialMetadataForUser(ownerId);
    const hasProviderKey =
      metadata.storageReady &&
      metadata.credentials.some((credential) => credential.provider === activeProvider);
    if (!hasProviderKey) return emptyEnrichmentRunSummary();
  } catch {
    return emptyEnrichmentRunSummary();
  }

  return processEnrichmentJobs(
    {
      jobs: createEnrichmentJobClient(),
      extract: extractUrlMetadata,
      fetchYouTubeMetadata: fetchYouTubeOEmbedMetadata,
      generate: createGenerateFn(),
    },
    {
      limit: options.limit ?? ENRICHMENT_WORKER_BATCH_LIMIT,
      userId: ownerId,
      provider: activeProvider,
    },
  );
}

/**
 * Cross-user scheduled enrichment worker invoked by the CRON_SECRET-protected
 * internal maintenance endpoint. Each job uses its own owner's active provider
 * and encrypted BYOK credential; Postgres filters out users without credentials.
 */
export async function processEnrichmentJobsForAllUsers(
  options: { limit?: number } = {},
): Promise<EnrichmentJobRunSummary> {
  if (!isEncryptionKeyConfigured()) {
    return emptyEnrichmentRunSummary();
  }

  return processEnrichmentJobs(
    {
      jobs: createEnrichmentJobClient(),
      extract: extractUrlMetadata,
      fetchYouTubeMetadata: fetchYouTubeOEmbedMetadata,
      generate: createGenerateFn(),
    },
    {
      limit: options.limit ?? 5,
      userId: null,
      provider: null,
    },
  );
}
