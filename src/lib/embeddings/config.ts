import {
  EMBEDDING_PROVIDER_IDS,
  type EmbeddingConfig,
  type EmbeddingProviderId,
} from "@/lib/embeddings/types";

/**
 * Verified Phase 5 embedding contract.
 *
 * Official Gemini Embedding documentation lists `gemini-embedding-001` for
 * text embeddings with 768 / 1536 / 3072 recommended output dimensions. 768 is
 * used here so pgvector HNSW indexing stays compatible and compact. The
 * installed @google/genai SDK exposes this through
 * `models.embedContent({ model, contents, config: { taskType,
 * outputDimensionality } })`.
 */
export const EMBEDDING_CONFIG: EmbeddingConfig = {
  provider: "google_gemini",
  model: "gemini-embedding-001",
  embeddingVersion: 1,
  dimensions: 768,
  documentTaskType: "RETRIEVAL_DOCUMENT",
  queryTaskType: "RETRIEVAL_QUERY",
  similarityOperator: "<=>",
  indexType: "hnsw",
};

export const EMBEDDING_MAX_CONTENT_CHARS = 6000;
export const EMBEDDING_MAX_QUERY_CHARS = 200;

export function isEmbeddingProviderId(value: unknown): value is EmbeddingProviderId {
  return typeof value === "string" && (EMBEDDING_PROVIDER_IDS as readonly string[]).includes(value);
}
