/** Client-safe rediscovery and recommendation vocabulary (no server imports). */

import type {
  RecommendationExplanation,
  RecommendationReason,
  RediscoverReason,
  RediscoverSection,
} from "./ranking";

export type {
  RecommendationExplanation,
  RecommendationExplanationKind,
  RecommendationReason,
  RediscoverReason,
  RediscoverSection,
} from "./ranking";

export const REDISCOVER_REASON_LABELS: Record<RediscoverReason, string> = {
  never_opened: "Saved a while ago and never opened",
  favorite_not_revisited: "A favourite you have not opened recently",
  not_seen_recently: "Not seen in your recent reading",
  recently_saved_unexplored: "Saved recently and not opened yet",
  continue_learning: "You marked this as in progress",
  marked_important: "Marked important in your library",
  favorite_knowledge: "A favourite worth revisiting",
  has_notes: "You saved notes on this resource",
  has_highlights: "You highlighted this resource",
  important_knowledge: "Important knowledge from your library",
  varied_rediscovery: "A varied pick from your library for today",
};

export const REDISCOVER_REASON_BADGE_LABELS: Record<RediscoverReason, string> = {
  never_opened: "Never opened",
  favorite_not_revisited: "Favourite",
  not_seen_recently: "Not seen recently",
  recently_saved_unexplored: "New & unexplored",
  continue_learning: "In progress",
  marked_important: "Important",
  favorite_knowledge: "Favourite",
  has_notes: "Has notes",
  has_highlights: "Has highlights",
  important_knowledge: "Important",
  varied_rediscovery: "Surprise pick",
};

export const REDISCOVER_SECTION_META: Record<
  RediscoverSection,
  { title: string; description: string }
> = {
  forgotten: {
    title: "Worth a second look",
    description: "Older saves you have not opened in the last two weeks.",
  },
  recent_unexplored: {
    title: "Recently saved, not explored",
    description: "Saved in the last two weeks with no recorded detail view.",
  },
  continue_learning: {
    title: "Continue learning",
    description: "Resources you marked in progress and have not just opened.",
  },
  important: {
    title: "Important knowledge",
    description: "Favourites, marked-important items, notes and highlights worth revisiting.",
  },
  random: {
    title: "A little surprise",
    description: "A date-seeded pick from across your library; it rotates each day.",
  },
};

export const RECOMMENDATION_REASON_LABELS: Record<RecommendationReason, string> = {
  similar_content: "Similar content",
  shared_metadata: "Shared topics",
};

function shortened(text: string, maxLength = 72): string {
  const trimmed = text.trim();
  if (trimmed.length <= maxLength) return trimmed;
  return `${trimmed.slice(0, maxLength - 1).trimEnd()}…`;
}

/**
 * Turns structured explanation data computed from real tags, collections,
 * type or ready embeddings into one honest sentence.
 */
export function describeRecommendationExplanation(explanation: RecommendationExplanation): string {
  const seed = shortened(explanation.seedTitle || "a saved resource");
  switch (explanation.kind) {
    case "similar_content":
      return `Similar content to “${seed}” from your active embedding space.`;
    case "shared_tags": {
      const tags = explanation.sharedTags.slice(0, 3).join(", ");
      return tags ? `Shares ${tags} with “${seed}”.` : `Related to “${seed}” through your tags.`;
    }
    case "shared_collection":
      return `In the same collection as “${seed}”.`;
    case "same_type":
      return `The same type of resource as “${seed}”.`;
    case "shared_metadata":
    default:
      return `Related to “${seed}” through tags, collections or type.`;
  }
}
