import "server-only";

import {
  listCredentialMetadataForUser,
  loadDecryptedCredentialForUser,
} from "@/lib/ai/credential-service";
import { isEncryptionKeyConfigured } from "@/lib/ai/encryption";
import { isAIProviderId } from "@/lib/ai/registry";
import type { AIProviderId } from "@/lib/ai/types";
import { createEmbeddingJobClient } from "@/lib/embeddings/embedding-job-client";
import { loadActiveEmbeddingContext } from "@/lib/embeddings/embedding-service";
import {
  EMBEDDING_WORKER_BATCH_LIMIT,
  emptyEmbeddingRunSummary,
  processEmbeddingJobs,
  type EmbeddingJobRunSummary,
} from "@/lib/embeddings/embedding-worker-core";
import { getEmbeddingProviderAdapter } from "@/lib/embeddings/provider-factory";

export type { EmbeddingJobRunSummary } from "@/lib/embeddings/embedding-worker-core";

/**
 * Processes queued embedding jobs for one verified user.
 *
 * Each job is embedded with the provider stored on the job row and that
 * provider's own encrypted BYOK credential. Claims are scoped to the user's
 * active provider (from `user_settings`), so an old provider's pending jobs
 * stay queued untouched: no extra API calls, no premature deletion, and no job
 * ever processed with another provider's model or key.
 *
 * When no provider is active, no jobs are claimed at all.
 *
 * Called from a best-effort `after()` hook on resource mutations, credential
 * changes and provider switches, and from the authenticated "Process pending
 * embeddings" action. Durable job state lives in Postgres, so a missed run is
 * retried by the next invocation or by stale-lock recovery.
 *
 * If the user has no credentials (or server encryption is not configured),
 * queued jobs are left untouched instead of being claimed and marked failed.
 */
export async function processEmbeddingJobsForUser(
  userId: string,
  options: { limit?: number } = {},
): Promise<EmbeddingJobRunSummary> {
  if (typeof userId !== "string" || !userId.trim()) {
    return emptyEmbeddingRunSummary();
  }
  const ownerId = userId.trim();

  if (!isEncryptionKeyConfigured()) {
    return emptyEmbeddingRunSummary();
  }

  try {
    const metadata = await listCredentialMetadataForUser(ownerId);
    const hasAnyKey = metadata.storageReady && metadata.credentials.length > 0;
    if (!hasAnyKey) {
      return emptyEmbeddingRunSummary();
    }
  } catch {
    // If credential metadata cannot be read, leave jobs queued for a later run.
    return emptyEmbeddingRunSummary();
  }

  const jobs = createEmbeddingJobClient();

  // Single active-provider resolver: the same one used by search and Ask.
  // No active provider (settings row missing, value NULL, or settings
  // unreadable) means no embedding work: nothing is claimed and nothing is
  // sent to a provider. Gemini is never chosen as an implicit default.
  let activeProvider: AIProviderId | null = null;
  try {
    const context = await loadActiveEmbeddingContext(ownerId);
    activeProvider = context.provider && isAIProviderId(context.provider) ? context.provider : null;
  } catch {
    activeProvider = null;
  }

  if (!activeProvider) {
    return emptyEmbeddingRunSummary();
  }

  return processEmbeddingJobs(
    {
      jobs,
      getAdapter: (provider) => {
        if (!isAIProviderId(provider)) {
          throw new Error("Unsupported embedding provider.");
        }
        return getEmbeddingProviderAdapter(provider);
      },
      loadCredential: (verifiedUserId, provider: AIProviderId) =>
        loadDecryptedCredentialForUser(verifiedUserId, provider),
    },
    {
      limit: options.limit ?? EMBEDDING_WORKER_BATCH_LIMIT,
      userId: ownerId,
      provider: activeProvider,
    },
  );
}

/**
 * Cross-user scheduled embedding worker invoked by the CRON_SECRET-protected
 * internal maintenance endpoint. Each job uses its own owner's provider and
 * encrypted BYOK credential.
 */
export async function processEmbeddingJobsForAllUsers(
  options: { limit?: number } = {},
): Promise<EmbeddingJobRunSummary> {
  if (!isEncryptionKeyConfigured()) {
    return emptyEmbeddingRunSummary();
  }

  return processEmbeddingJobs(
    {
      jobs: createEmbeddingJobClient(),
      getAdapter: (provider) => {
        if (!isAIProviderId(provider)) {
          throw new Error("Unsupported embedding provider.");
        }
        return getEmbeddingProviderAdapter(provider);
      },
      loadCredential: (verifiedUserId, provider: AIProviderId) =>
        loadDecryptedCredentialForUser(verifiedUserId, provider),
    },
    {
      limit: options.limit ?? 8,
      userId: null,
      provider: null,
    },
  );
}
