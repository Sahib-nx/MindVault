import type { EmbeddingProviderId, EmbeddingTaskType } from "@/lib/embeddings/types";

export interface EmbeddingResult {
  providerId: EmbeddingProviderId;
  modelId: string;
  dimensions: number;
  values: number[];
}

export interface EmbeddingProviderRequest {
  apiKey: string;
  text: string;
}

export interface EmbeddingTextRequest extends EmbeddingProviderRequest {
  taskType: EmbeddingTaskType;
}

/**
 * Provider contract for embedding generation. It is intentionally separate
 * from the Phase 4 text-generation `AIProviderAdapter`: credentials are passed
 * in by the server-only embedding service and never stored on the adapter.
 */
export interface EmbeddingProviderAdapter {
  readonly providerId: EmbeddingProviderId;
  readonly modelId: string;
  readonly dimensions: number;
  embedDocument(input: EmbeddingProviderRequest): Promise<EmbeddingResult>;
  embedQuery(input: EmbeddingProviderRequest): Promise<EmbeddingResult>;
  embedText(input: EmbeddingTextRequest): Promise<EmbeddingResult>;
}
