import type { AIProviderId } from "@/lib/ai/types";

/**
 * Verified answer model used for autonomous enrichment for each provider.
 *
 * These identifiers match the Phase 9 database contract
 * (`private.active_answer_model`) and are intentionally distinct from the
 * embedding model identifiers stored in the same durable job table.
 */
export const ENRICHMENT_ANSWER_MODELS: Record<AIProviderId, string> = {
  google_gemini: "gemini-3.5-flash-lite",
  nvidia_nemotron: "nvidia/nemotron-3.5-lightning-30b-a3b",
};

export function getEnrichmentAnswerModel(provider: AIProviderId): string {
  return ENRICHMENT_ANSWER_MODELS[provider];
}

export function isEnrichmentAnswerModel(provider: string, model: string): boolean {
  if (provider !== "google_gemini" && provider !== "nvidia_nemotron") return false;
  return ENRICHMENT_ANSWER_MODELS[provider] === model;
}

export const ENRICHMENT_WORKER_ID = "mindvault-enrichment-worker";
export const ENRICHMENT_WORKER_BATCH_LIMIT = 3;
export const ENRICHMENT_MAX_OUTPUT_TOKENS = 1_200;
