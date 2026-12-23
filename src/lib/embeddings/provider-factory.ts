import { AIError } from "@/lib/ai/errors";
import { isEmbeddingProviderId } from "@/lib/embeddings/config";
import type { EmbeddingProviderAdapter } from "@/lib/embeddings/provider-interface";
import { createGeminiEmbeddingAdapter } from "@/lib/embeddings/providers/gemini";
import { createNvidiaEmbeddingAdapter } from "@/lib/embeddings/providers/nvidia";
import type { EmbeddingProviderId } from "@/lib/embeddings/types";

const geminiAdapter = createGeminiEmbeddingAdapter();
const nvidiaAdapter = createNvidiaEmbeddingAdapter();

const ADAPTERS: Partial<Record<EmbeddingProviderId, EmbeddingProviderAdapter>> = {
  google_gemini: geminiAdapter,
  nvidia_nemotron: nvidiaAdapter,
};

/**
 * Returns the verified embedding adapter for a provider. Only providers with a
 * verified embedding API are registered; NVIDIA text generation is never
 * assumed to provide embeddings.
 */
export function getEmbeddingProviderAdapter(providerId: string): EmbeddingProviderAdapter {
  if (!isEmbeddingProviderId(providerId)) {
    throw new AIError("unsupported_model", {
      message: "That embedding provider is not supported.",
    });
  }
  const adapter = ADAPTERS[providerId];
  if (!adapter) {
    throw new AIError("unsupported_model", {
      message: "That embedding provider is not supported.",
    });
  }
  return adapter;
}
