import type { EmbeddingSettingsSummary } from "@/lib/embeddings/types";

export type SemanticAvailabilityCode =
  | "ready"
  | "no_active_provider"
  | "incompatible_embeddings"
  | "storage_not_ready"
  | "credential_missing"
  | "encryption_not_configured"
  | "no_embeddings"
  | "embeddings_pending"
  | "embeddings_failed";

export interface SemanticAvailability {
  available: boolean;
  code: SemanticAvailabilityCode;
  message: string;
  /** True when the user can retry/process embedding jobs from the UI. */
  canProcess: boolean;
  /** True when failures may be resolved by retrying jobs. */
  retryable: boolean;
}

const FAILURE_LABELS: Record<string, string> = {
  credential_missing: "no API key for the active provider",
  invalid_api_key: "the API key was rejected",
  insufficient_permissions: "the API key lacks permission",
  missing_encryption_key: "server encryption is not configured",
  invalid_encryption_key: "server encryption is misconfigured",
  credential_decryption_failed: "the saved API key could not be decrypted",
  model_unavailable: "the embedding model is unavailable",
  unsupported_model: "the embedding model is not supported",
  rate_limited: "the provider rate limit was reached",
  provider_unavailable: "the provider was temporarily unavailable",
  timeout: "the provider timed out",
  malformed_response: "the provider returned an unexpected response",
  invalid_request: "the request was rejected",
  stale_lock: "a worker stopped before finishing",
  unknown_error: "an unexpected error occurred",
};

export function describeFailureCode(code: string | null | undefined): string {
  if (!code) return "an unexpected error occurred";
  return FAILURE_LABELS[code] ?? "an unexpected error occurred";
}

/**
 * Pure summary of whether semantic search can run for a user, derived only
 * from safe aggregate counts and configuration booleans (never vectors/keys).
 *
 * The embedding space follows the active provider. Without a selected
 * provider, or with a provider that has no verified embedding model, semantic
 * retrieval is unavailable; keyword search keeps working.
 */
export function getSemanticAvailability(summary: EmbeddingSettingsSummary): SemanticAvailability {
  const { status, config } = summary;
  const providerName = summary.activeProviderDisplayName ?? "your active provider";
  const embeddingModel = summary.embeddingModelDisplayName ?? "the embedding model";

  if (!summary.activeProvider) {
    return {
      available: false,
      code: "no_active_provider",
      message:
        "Select an AI provider in Settings → AI Providers to enable semantic search and Ask MindVault. Keyword search works without a provider.",
      canProcess: false,
      retryable: false,
    };
  }

  if (!config) {
    return {
      available: false,
      code: "incompatible_embeddings",
      message: `${providerName} has no verified embedding model, so semantic search is unavailable. Keyword search still works.`,
      canProcess: false,
      retryable: false,
    };
  }

  if (!status.storageReady) {
    return {
      available: false,
      code: "storage_not_ready",
      message: "Semantic search needs the Phase 5 database migration. Keyword search still works.",
      canProcess: false,
      retryable: false,
    };
  }

  if (!summary.encryptionConfigured) {
    return {
      available: false,
      code: "encryption_not_configured",
      message:
        "AI credential encryption is not configured on the server, so saved provider keys cannot be used for embeddings.",
      canProcess: false,
      retryable: false,
    };
  }

  if (!summary.credentialConfigured) {
    return {
      available: false,
      code: "credential_missing",
      message: `Add a ${providerName} API key in Settings → AI Providers to enable ${embeddingModel} embeddings. Keyword search works without a key.`,
      canProcess: false,
      retryable: false,
    };
  }

  const pendingWork = status.pendingCount + status.queuedJobs + status.runningJobs > 0;
  const failures = status.failedCount + status.failedJobs > 0;

  if (status.readyCount > 0) {
    return {
      available: true,
      code: "ready",
      message:
        pendingWork || failures
          ? `${status.readyCount} of ${status.totalCount} resources are ready for semantic search with ${embeddingModel}.`
          : `Semantic search is ready with ${embeddingModel}.`,
      canProcess: pendingWork || failures,
      retryable: failures,
    };
  }

  if (pendingWork) {
    return {
      available: false,
      code: "embeddings_pending",
      message: `${providerName} embeddings are still being prepared. Keyword search works right now.`,
      canProcess: true,
      retryable: false,
    };
  }

  if (failures) {
    return {
      available: false,
      code: "embeddings_failed",
      message: `Embedding generation failed (${describeFailureCode(status.lastFailureCode)}). Keyword search still works.`,
      canProcess: true,
      retryable: true,
    };
  }

  return {
    available: false,
    code: "no_embeddings",
    message:
      "No embeddings are ready yet for the active provider. Save or update a resource to start preparing semantic search, or keep using Keyword search.",
    canProcess: false,
    retryable: false,
  };
}
