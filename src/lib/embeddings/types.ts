/**
 * Client-safe embedding configuration and status types.
 *
 * The active text-generation provider owns embedding generation: the selected
 * provider's answer model answers Ask MindVault, and the same provider's
 * embedding model indexes and searches the library. There is no second
 * embedding-provider selector.
 */

import { AI_PROVIDER_IDS, type AIProviderId } from "@/lib/ai/types";

export const EMBEDDING_PROVIDER_IDS = AI_PROVIDER_IDS;
export type EmbeddingProviderId = AIProviderId;

export type EmbeddingTaskType = "RETRIEVAL_DOCUMENT" | "RETRIEVAL_QUERY" | "passage" | "query";

export interface EmbeddingConfig {
  provider: EmbeddingProviderId;
  model: string;
  embeddingVersion: number;
  /** Output dimensionality stored in pgvector (768 for the active model). */
  dimensions: number;
  documentTaskType: EmbeddingTaskType;
  queryTaskType: EmbeddingTaskType;
  /** pgvector cosine distance operator used for semantic similarity. */
  similarityOperator: "<=>";
  /** pgvector index used for approximate nearest-neighbour recall. */
  indexType: "hnsw";
}

export interface EmbeddingStatusSummary {
  /** False when the Phase 5 migration/RPCs are not available. */
  storageReady: boolean;
  totalCount: number;
  readyCount: number;
  pendingCount: number;
  failedCount: number;
  queuedJobs: number;
  runningJobs: number;
  failedJobs: number;
  lastFailureCode: string | null;
}

export interface EmbeddingSettingsSummary {
  /** The provider selected in Settings → AI Providers, or null. */
  activeProvider: AIProviderId | null;
  activeProviderDisplayName: string | null;
  /** Answer-generation model for the active provider (display only). */
  answerModelId: string | null;
  answerModelDisplayName: string | null;
  /**
   * Embedding space that follows the active provider. Null when no provider is
   * selected, which also means semantic retrieval is unavailable.
   */
  config: EmbeddingConfig | null;
  /** Human-readable embedding model name for the active provider. */
  embeddingModelDisplayName: string | null;
  /** Counts for the ACTIVE provider's embedding space only. */
  status: EmbeddingStatusSummary;
  /** True when the active provider has a saved BYOK credential. */
  credentialConfigured: boolean;
  /** True when the server encryption key is configured. */
  encryptionConfigured: boolean;
}
