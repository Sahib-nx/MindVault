import { AIError } from "@/lib/ai/errors";
import type { AIProviderAdapter } from "@/lib/ai/provider-interface";
import { createGeminiAdapter } from "@/lib/ai/providers/gemini";
import { createNvidiaAdapter } from "@/lib/ai/providers/nvidia";
import { isAIProviderId } from "@/lib/ai/registry";
import type { AIProviderId } from "@/lib/ai/types";

const geminiAdapter = createGeminiAdapter();
const nvidiaAdapter = createNvidiaAdapter();

const ADAPTERS: Record<AIProviderId, AIProviderAdapter> = {
  google_gemini: geminiAdapter,
  nvidia_nemotron: nvidiaAdapter,
};

/** Returns the typed adapter for a provider. Unknown providers are rejected. */
export function getProviderAdapter(providerId: AIProviderId): AIProviderAdapter {
  if (!isAIProviderId(providerId)) {
    throw new AIError("invalid_request", { message: "That AI provider is not supported." });
  }
  const adapter = ADAPTERS[providerId];
  if (!adapter) {
    throw new AIError("invalid_request", { message: "That AI provider is not supported." });
  }
  return adapter;
}
