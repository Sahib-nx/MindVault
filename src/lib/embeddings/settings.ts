import type { AIProviderId } from "@/lib/ai/types";
import { getEmbeddingConfigForProvider } from "@/lib/embeddings/registry";
import type { EmbeddingConfig } from "@/lib/embeddings/types";

/**
 * Runs a callback with the verified embedding space of a provider.
 *
 * Centralizes "embedding provider follows the answer provider" so routes and
 * actions never rebuild provider/model selection themselves. Throws when the
 * provider has no verified embedding space.
 */
export function withActiveEmbeddingConfig<T>(
  provider: AIProviderId,
  run: (config: EmbeddingConfig) => T,
): T {
  return run(getEmbeddingConfigForProvider(provider));
}
