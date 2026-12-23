/**
 * Client-safe registry of verified embedding spaces.
 *
 * The active text-generation provider also owns embedding generation. Each
 * provider has exactly one verified embedding space (provider + model +
 * version + dimensions). Semantic search filters on that triple, so vectors
 * from two providers are never compared.
 */

import { AI_PROVIDER_IDS, type AIProviderId } from "@/lib/ai/types";
import { EMBEDDING_CONFIG } from "@/lib/embeddings/config";
import type { EmbeddingConfig } from "@/lib/embeddings/types";

/** Shared stored dimensionality. Both spaces are requested at this size. */
export const EMBEDDING_DIMENSIONS = 768;

/** Google Gemini — gemini-embedding-001 (canonical Phase 5 contract). */
export const GEMINI_EMBEDDING_CONFIG: EmbeddingConfig = EMBEDDING_CONFIG;

/**
 * NVIDIA Nemotron 3.5 Embed 1B.
 *
 * Verified against the NVIDIA API reference for
 * `POST https://integrate.api.nvidia.com/v1/embeddings`:
 * - hosted model id `nvidia/nemotron-3.5-embed-1b`
 * - `input_type` is required: `passage` for documents, `query` for questions
 * - `dimensions` accepts 128–2048; native size is 2048
 * - `encoding_format` / `embedding_type` `float`, `modality` `text`
 *
 * The model card also lists `nvidia/Nemotron-3.5-Embed-1B-BF16`, but that is
 * the NIM/Hugging Face identifier. The hosted API catalog answers to the
 * lowercase ids, so the hosted id is used here.
 */
export const NVIDIA_EMBEDDING_CONFIG: EmbeddingConfig = {
  provider: "nvidia_nemotron",
  model: "nvidia/nemotron-3.5-embed-1b",
  embeddingVersion: 1,
  dimensions: EMBEDDING_DIMENSIONS,
  documentTaskType: "passage",
  queryTaskType: "query",
  similarityOperator: "<=>",
  indexType: "hnsw",
};

export const EMBEDDING_CONFIGS: Record<AIProviderId, EmbeddingConfig> = {
  google_gemini: GEMINI_EMBEDDING_CONFIG,
  nvidia_nemotron: NVIDIA_EMBEDDING_CONFIG,
};

export function getEmbeddingConfigForProvider(provider: AIProviderId): EmbeddingConfig {
  const config = EMBEDDING_CONFIGS[provider];
  if (!config) {
    throw new Error(`No verified embedding space for provider ${provider}.`);
  }
  return config;
}

/** Returns the verified embedding space, or null for unknown providers. */
export function findEmbeddingConfigForProvider(
  provider: string | null | undefined,
): EmbeddingConfig | null {
  // The canonical provider list lives in AI_PROVIDER_IDS, so a renamed or
  // added provider cannot drift between generation and embeddings.
  if (typeof provider === "string" && (AI_PROVIDER_IDS as readonly string[]).includes(provider)) {
    return EMBEDDING_CONFIGS[provider as AIProviderId];
  }
  return null;
}
