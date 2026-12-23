import {
  AIError,
  classifyProviderError,
  mapProviderHttpStatusToAIErrorCode,
} from "@/lib/ai/errors";
import type {
  EmbeddingProviderAdapter,
  EmbeddingProviderRequest,
  EmbeddingResult,
  EmbeddingTextRequest,
} from "@/lib/embeddings/provider-interface";
import { NVIDIA_EMBEDDING_CONFIG } from "@/lib/embeddings/registry";
import type { EmbeddingTaskType } from "@/lib/embeddings/types";

export const NVIDIA_EMBEDDINGS_ENDPOINT = "https://integrate.api.nvidia.com/v1/embeddings";
export const NVIDIA_EMBEDDING_TIMEOUT_MS = 15_000;

export type FetchLike = typeof fetch;

export interface NvidiaEmbeddingRequestBody {
  model: string;
  input: string;
  input_type: "passage" | "query";
  dimensions: number;
  encoding_format: "float";
  embedding_type: "float";
  modality: "text";
  truncate: "END";
}

function isAbortError(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const record = error as { name?: unknown; message?: unknown };
  const name = typeof record.name === "string" ? record.name.toLowerCase() : "";
  const message = typeof record.message === "string" ? record.message.toLowerCase() : "";
  return (
    name === "aborterror" ||
    name === "timeouterror" ||
    message.includes("aborted") ||
    message.includes("timed out")
  );
}

function toInputType(taskType: EmbeddingTaskType): "passage" | "query" {
  return taskType === "query" || taskType === "RETRIEVAL_QUERY" ? "query" : "passage";
}

/** Extracts `data[0].embedding` from the OpenAI-compatible response. */
export function extractNvidiaEmbedding(payload: unknown, expectedDimensions: number): number[] {
  if (typeof payload !== "object" || payload === null) {
    throw new AIError("malformed_response", { providerId: "nvidia_nemotron" });
  }
  const data = (payload as { data?: unknown }).data;
  if (!Array.isArray(data) || data.length === 0) {
    throw new AIError("malformed_response", { providerId: "nvidia_nemotron" });
  }
  const first = data[0];
  if (typeof first !== "object" || first === null) {
    throw new AIError("malformed_response", { providerId: "nvidia_nemotron" });
  }
  const embedding = (first as { embedding?: unknown }).embedding;
  if (!Array.isArray(embedding) || embedding.length !== expectedDimensions) {
    throw new AIError("malformed_response", { providerId: "nvidia_nemotron" });
  }
  for (const value of embedding) {
    if (typeof value !== "number" || !Number.isFinite(value)) {
      throw new AIError("malformed_response", { providerId: "nvidia_nemotron" });
    }
  }
  return embedding as number[];
}

/**
 * NVIDIA Nemotron embedding adapter for the fixed hosted endpoint.
 *
 * The endpoint and model id are constants: nothing about them comes from the
 * client. `input_type` is set from the embedding task, so documents use
 * `passage` and questions use `query` exactly as the model requires.
 */
export function createNvidiaEmbeddingAdapter(options?: {
  fetchImpl?: FetchLike;
  timeoutMs?: number;
}): EmbeddingProviderAdapter {
  const timeoutMs = options?.timeoutMs ?? NVIDIA_EMBEDDING_TIMEOUT_MS;
  const fetchImpl = options?.fetchImpl ?? fetch;

  async function embed(
    apiKey: string,
    text: string,
    taskType: EmbeddingTaskType,
  ): Promise<EmbeddingResult> {
    const trimmed = typeof text === "string" ? text.trim() : "";
    if (!trimmed) {
      throw new AIError("invalid_request", {
        message: "Text is required to create an embedding.",
        providerId: "nvidia_nemotron",
      });
    }

    const body: NvidiaEmbeddingRequestBody = {
      model: NVIDIA_EMBEDDING_CONFIG.model,
      input: trimmed,
      input_type: toInputType(taskType),
      dimensions: NVIDIA_EMBEDDING_CONFIG.dimensions,
      encoding_format: "float",
      embedding_type: "float",
      modality: "text",
      truncate: "END",
    };

    const controller = new AbortController();
    let timedOut = false;
    const timeoutHandle = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);

    try {
      const response = await fetchImpl(NVIDIA_EMBEDDINGS_ENDPOINT, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      });

      if (!response.ok) {
        let detail = "";
        try {
          detail = await response.text();
        } catch {
          // Classification falls back to the status code.
        }
        const code = mapProviderHttpStatusToAIErrorCode(response.status, detail.slice(0, 4000));
        throw new AIError(code, { providerId: "nvidia_nemotron" });
      }

      let payload: unknown;
      try {
        payload = await response.json();
      } catch {
        throw new AIError("malformed_response", { providerId: "nvidia_nemotron" });
      }

      return {
        providerId: "nvidia_nemotron",
        modelId: NVIDIA_EMBEDDING_CONFIG.model,
        dimensions: NVIDIA_EMBEDDING_CONFIG.dimensions,
        values: extractNvidiaEmbedding(payload, NVIDIA_EMBEDDING_CONFIG.dimensions),
      };
    } catch (error) {
      if (error instanceof AIError) throw error;
      if (timedOut || isAbortError(error)) {
        throw new AIError("timeout", { providerId: "nvidia_nemotron" });
      }
      throw classifyProviderError(error, "nvidia_nemotron");
    } finally {
      clearTimeout(timeoutHandle);
    }
  }

  return {
    providerId: "nvidia_nemotron",
    modelId: NVIDIA_EMBEDDING_CONFIG.model,
    dimensions: NVIDIA_EMBEDDING_CONFIG.dimensions,
    embedDocument: (input: EmbeddingProviderRequest) =>
      embed(input.apiKey, input.text, NVIDIA_EMBEDDING_CONFIG.documentTaskType),
    embedQuery: (input: EmbeddingProviderRequest) =>
      embed(input.apiKey, input.text, NVIDIA_EMBEDDING_CONFIG.queryTaskType),
    embedText: (input: EmbeddingTextRequest) => embed(input.apiKey, input.text, input.taskType),
  };
}
