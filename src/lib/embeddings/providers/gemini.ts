import { GoogleGenAI } from "@google/genai";

import { EMBEDDING_CONFIG } from "@/lib/embeddings/config";
import type {
  EmbeddingProviderAdapter,
  EmbeddingProviderRequest,
  EmbeddingResult,
  EmbeddingTextRequest,
} from "@/lib/embeddings/provider-interface";
import type { EmbeddingTaskType } from "@/lib/embeddings/types";
import { AIError, classifyProviderError } from "@/lib/ai/errors";

export const GEMINI_EMBEDDING_TIMEOUT_MS = 15_000;

export interface GeminiEmbedContentParams {
  model: string;
  contents: string;
  config: {
    taskType: EmbeddingTaskType;
    outputDimensionality: number;
  };
}

export interface GeminiEmbedContentResponse {
  embeddings?: { values?: number[] }[];
}

export interface GeminiEmbeddingClientLike {
  models: {
    embedContent(params: GeminiEmbedContentParams): Promise<GeminiEmbedContentResponse>;
  };
}

export type GeminiEmbeddingClientFactory = (apiKey: string) => GeminiEmbeddingClientLike;

function defaultClientFactory(apiKey: string, timeoutMs: number): GeminiEmbeddingClientLike {
  const client = new GoogleGenAI({
    apiKey,
    httpOptions: { timeout: timeoutMs },
  });
  return client as unknown as GeminiEmbeddingClientLike;
}

function validateEmbedding(values: unknown, expectedDimensions: number): number[] {
  if (!Array.isArray(values) || values.length !== expectedDimensions) {
    throw new AIError("malformed_response", { providerId: "google_gemini" });
  }
  for (const value of values) {
    if (typeof value !== "number" || !Number.isFinite(value)) {
      throw new AIError("malformed_response", { providerId: "google_gemini" });
    }
  }
  return values as number[];
}

/**
 * Google Gemini embedding adapter using the official @google/genai SDK.
 *
 * This adapter is separate from the Phase 4 text-generation adapter: it only
 * calls `models.embedContent`, sends the verified embedding model and output
 * dimensionality, and never changes generation defaults or stores content.
 */
export function createGeminiEmbeddingAdapter(options?: {
  clientFactory?: GeminiEmbeddingClientFactory;
  timeoutMs?: number;
}): EmbeddingProviderAdapter {
  const timeoutMs = options?.timeoutMs ?? GEMINI_EMBEDDING_TIMEOUT_MS;
  const clientFactory =
    options?.clientFactory ?? ((apiKey: string) => defaultClientFactory(apiKey, timeoutMs));

  async function embed(
    apiKey: string,
    text: string,
    taskType: EmbeddingTaskType,
  ): Promise<EmbeddingResult> {
    const trimmed = typeof text === "string" ? text.trim() : "";
    if (!trimmed) {
      throw new AIError("invalid_request", {
        message: "Text is required to create an embedding.",
        providerId: "google_gemini",
      });
    }

    try {
      const client = clientFactory(apiKey);
      const response = await client.models.embedContent({
        model: EMBEDDING_CONFIG.model,
        contents: trimmed,
        config: {
          taskType,
          outputDimensionality: EMBEDDING_CONFIG.dimensions,
        },
      });
      const values = validateEmbedding(
        response?.embeddings?.[0]?.values,
        EMBEDDING_CONFIG.dimensions,
      );
      return {
        providerId: EMBEDDING_CONFIG.provider,
        modelId: EMBEDDING_CONFIG.model,
        dimensions: EMBEDDING_CONFIG.dimensions,
        values,
      };
    } catch (error) {
      if (error instanceof AIError) throw error;
      throw classifyProviderError(error, "google_gemini");
    }
  }

  return {
    providerId: EMBEDDING_CONFIG.provider,
    modelId: EMBEDDING_CONFIG.model,
    dimensions: EMBEDDING_CONFIG.dimensions,
    embedDocument: (input: EmbeddingProviderRequest) =>
      embed(input.apiKey, input.text, EMBEDDING_CONFIG.documentTaskType),
    embedQuery: (input: EmbeddingProviderRequest) =>
      embed(input.apiKey, input.text, EMBEDDING_CONFIG.queryTaskType),
    embedText: (input: EmbeddingTextRequest) => embed(input.apiKey, input.text, input.taskType),
  };
}
