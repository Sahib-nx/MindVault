import type { Resource } from "@/types";
import type {
  RecommendationExplanation,
  RecommendationReason,
} from "@/features/rediscover/ranking";

/** One related resource with an explanation computed from real signals. */
export interface Recommendation {
  resource: Resource;
  reason: RecommendationReason;
  explanation: RecommendationExplanation;
}

export interface RecommendationResult {
  items: Recommendation[];
  /** False when the Phase 7 recommendation RPC is not available yet. */
  storageReady: boolean;
  /** True when the active embedding space was used, not the metadata fallback. */
  usedEmbeddings: boolean;
}
