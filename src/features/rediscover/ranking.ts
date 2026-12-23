/**
 * Pure rediscovery and recommendation ranking.
 *
 * This module is intentionally client-safe and has no database, server or
 * provider imports, so the ranking and explanation rules can be unit-tested
 * directly and reused by both server queries and client views.
 */

export type RediscoverReason =
  | "never_opened"
  | "favorite_not_revisited"
  | "not_seen_recently"
  | "recently_saved_unexplored"
  | "continue_learning"
  | "marked_important"
  | "favorite_knowledge"
  | "has_notes"
  | "has_highlights"
  | "important_knowledge"
  | "varied_rediscovery";

export type RediscoverSection =
  "forgotten" | "recent_unexplored" | "continue_learning" | "important" | "random";

export const REDISCOVERY_SECTIONS: readonly RediscoverSection[] = [
  "forgotten",
  "recent_unexplored",
  "continue_learning",
  "important",
  "random",
];

/** Sections are shown in this order on the Rediscover page. */
export const REDISCOVERY_DISPLAY_ORDER: readonly RediscoverSection[] = [
  "forgotten",
  "recent_unexplored",
  "continue_learning",
  "important",
  "random",
];

/**
 * Duplicate suppression priority. A resource can match several sections (for
 * example an old resource marked "learning" and never opened); it is assigned
 * to the most specific section first and removed from later sections.
 */
export const REDISCOVERY_DEDUPE_ORDER: readonly RediscoverSection[] = [
  "continue_learning",
  "recent_unexplored",
  "forgotten",
  "important",
  "random",
];

const REDISCOVER_REASON_VALUES: readonly RediscoverReason[] = [
  "never_opened",
  "favorite_not_revisited",
  "not_seen_recently",
  "recently_saved_unexplored",
  "continue_learning",
  "marked_important",
  "favorite_knowledge",
  "has_notes",
  "has_highlights",
  "important_knowledge",
  "varied_rediscovery",
];

export function isRediscoverSection(value: unknown): value is RediscoverSection {
  return typeof value === "string" && (REDISCOVERY_SECTIONS as readonly string[]).includes(value);
}

export function isRediscoverReason(value: unknown): value is RediscoverReason {
  return (
    typeof value === "string" && (REDISCOVER_REASON_VALUES as readonly string[]).includes(value)
  );
}

export function asRediscoverReason(value: unknown): RediscoverReason {
  return isRediscoverReason(value) ? value : "not_seen_recently";
}

export type RecommendationReason = "similar_content" | "shared_metadata";

export type RecommendationExplanationKind =
  "similar_content" | "shared_tags" | "shared_collection" | "same_type" | "shared_metadata";

export interface RecommendationExplanation {
  kind: RecommendationExplanationKind;
  seedTitle: string;
  sharedTags: string[];
  sharedCollectionCount: number;
  sameType: boolean;
}

/** The minimal resource shape needed to explain and rank a recommendation. */
export interface ResourceSignals {
  id: string;
  title: string;
  status: string;
  type: string;
  tags: string[];
  collectionIds: string[];
}

export interface RecommendationCandidate<T extends ResourceSignals = ResourceSignals> {
  resource: T;
  seed: ResourceSignals;
  seedId: string;
  reason: RecommendationReason;
  /** Original position from the SQL helper; lower is a closer match. */
  order: number;
}

export interface RankedRecommendation<T extends ResourceSignals = ResourceSignals> {
  resource: T;
  reason: RecommendationReason;
  explanation: RecommendationExplanation;
  seedId: string;
  seedTitle: string;
  score: number;
}

function normalizedTag(value: string): string {
  return value.trim().toLowerCase();
}

function sharedTagsBetween(
  candidateTags: readonly string[],
  seedTags: readonly string[],
): string[] {
  const seed = new Set(seedTags.map(normalizedTag).filter(Boolean));
  const seen = new Set<string>();
  const shared: string[] = [];
  for (const raw of candidateTags) {
    const key = normalizedTag(raw);
    if (!key || !seed.has(key) || seen.has(key)) continue;
    seen.add(key);
    shared.push(raw.trim());
  }
  return shared.sort((a, b) => a.localeCompare(b));
}

function sharedCollectionCountBetween(
  candidateCollections: readonly string[],
  seedCollections: readonly string[],
): number {
  const seed = new Set(seedCollections.filter(Boolean));
  const seen = new Set<string>();
  for (const id of candidateCollections) {
    if (id && seed.has(id)) seen.add(id);
  }
  return seen.size;
}

export function buildRecommendationExplanation(
  candidate: Pick<RecommendationCandidate, "resource" | "seed" | "reason">,
): RecommendationExplanation {
  const sharedTags = sharedTagsBetween(candidate.resource.tags ?? [], candidate.seed.tags ?? []);
  const sharedCollectionCount = sharedCollectionCountBetween(
    candidate.resource.collectionIds ?? [],
    candidate.seed.collectionIds ?? [],
  );
  const sameType = candidate.resource.type === candidate.seed.type;

  let kind: RecommendationExplanationKind;
  if (candidate.reason === "similar_content") {
    kind = "similar_content";
  } else if (sharedTags.length > 0) {
    kind = "shared_tags";
  } else if (sharedCollectionCount > 0) {
    kind = "shared_collection";
  } else if (sameType) {
    kind = "same_type";
  } else {
    kind = "shared_metadata";
  }

  return {
    kind,
    seedTitle: candidate.seed.title,
    sharedTags,
    sharedCollectionCount,
    sameType,
  };
}

function metadataStrength(explanation: RecommendationExplanation): number {
  return (
    explanation.sharedTags.length * 2 +
    explanation.sharedCollectionCount * 3 +
    (explanation.sameType ? 1 : 0)
  );
}

/**
 * Similar-content matches outrank metadata matches; metadata matches are
 * ranked by shared collections (3), tags (2) and type (1). `order` only
 * breaks ties so closer SQL results stay first.
 */
export function scoreRecommendation(
  candidate: Pick<RecommendationCandidate, "resource" | "seed" | "reason" | "order">,
): number {
  const explanation = buildRecommendationExplanation(candidate);
  const base = candidate.reason === "similar_content" ? 10_000 : 0;
  const orderPenalty = Math.min(Math.max(Math.floor(candidate.order), 0), 99);
  return base + metadataStrength(explanation) * 100 - orderPenalty;
}

export interface RankRecommendationsOptions {
  limit?: number;
  /** Resource ids to suppress (dismissed items, seeds, or items already shown). */
  excludeIds?: Iterable<string>;
}

/**
 * Filters archived, self-referencing, excluded and unrelated candidates,
 * suppresses duplicates by keeping the highest-scoring reason, and returns a
 * bounded deterministic list.
 */
export function rankRecommendations<T extends ResourceSignals>(
  candidates: readonly RecommendationCandidate<T>[],
  options: RankRecommendationsOptions = {},
): RankedRecommendation<T>[] {
  const limit = Math.min(12, Math.max(1, Math.floor(options.limit ?? 6)));
  const excluded = new Set(options.excludeIds ?? []);
  const byId = new Map<string, RankedRecommendation<T>>();

  for (const candidate of candidates) {
    const resource = candidate?.resource;
    const seed = candidate?.seed;
    if (!resource || !seed) continue;
    if (resource.status === "archived") continue;
    if (resource.id === candidate.seedId) continue;
    if (excluded.has(resource.id)) continue;

    const explanation = buildRecommendationExplanation(candidate);
    if (candidate.reason !== "similar_content" && metadataStrength(explanation) === 0) {
      continue;
    }

    const ranked: RankedRecommendation<T> = {
      resource,
      reason: candidate.reason,
      explanation,
      seedId: candidate.seedId,
      seedTitle: seed.title,
      score: scoreRecommendation(candidate),
    };
    const existing = byId.get(resource.id);
    if (!existing || ranked.score > existing.score) byId.set(resource.id, ranked);
  }

  return Array.from(byId.values())
    .sort((a, b) => b.score - a.score || a.resource.id.localeCompare(b.resource.id))
    .slice(0, limit);
}

export interface RediscoverItemShape<T extends { id: string; status: string }> {
  resource: T;
  reason: RediscoverReason;
}

export interface BuiltRediscoverSection<T extends { id: string; status: string }> {
  section: RediscoverSection;
  items: RediscoverItemShape<T>[];
}

export interface BuiltRediscoverFeed<T extends { id: string; status: string }> {
  sections: BuiltRediscoverSection<T>[];
  items: Array<RediscoverItemShape<T> & { section: RediscoverSection }>;
  duplicateCount: number;
}

export interface BuildRediscoveryFeedOptions {
  dismissedIds?: Iterable<string>;
  excludeIds?: Iterable<string>;
}

/**
 * Merges per-section rows, removes archived/dismissed/excluded rows, and
 * suppresses duplicates across sections using the dedupe priority order.
 * Empty sections are omitted from the returned display list.
 */
export function buildRediscoveryFeed<T extends { id: string; status: string }>(
  inputs: Partial<Record<RediscoverSection, readonly RediscoverItemShape<T>[]>>,
  options: BuildRediscoveryFeedOptions = {},
): BuiltRediscoverFeed<T> {
  const dismissed = new Set(options.dismissedIds ?? []);
  const excluded = new Set(options.excludeIds ?? []);
  const seen = new Set<string>();
  let duplicateCount = 0;
  const keptBySection = new Map<RediscoverSection, RediscoverItemShape<T>[]>();

  for (const section of REDISCOVERY_DEDUPE_ORDER) {
    const kept: RediscoverItemShape<T>[] = [];
    for (const item of inputs[section] ?? []) {
      const resource = item?.resource;
      const id = resource?.id;
      if (!resource || !id) continue;
      if (resource.status === "archived") continue;
      if (dismissed.has(id) || excluded.has(id)) continue;
      if (seen.has(id)) {
        duplicateCount += 1;
        continue;
      }
      seen.add(id);
      kept.push({ resource, reason: asRediscoverReason(item.reason) });
    }
    keptBySection.set(section, kept);
  }

  const sections = REDISCOVERY_DISPLAY_ORDER.map((section) => ({
    section,
    items: keptBySection.get(section) ?? [],
  })).filter((section) => section.items.length > 0);

  return {
    sections,
    items: sections.flatMap((section) =>
      section.items.map((item) => ({ ...item, section: section.section })),
    ),
    duplicateCount,
  };
}

/**
 * Appends a paginated page of rediscovery items without repeating any id
 * already shown (including ids assigned to another section).
 */
export function appendUniqueRediscoveryItems<T extends { id: string; status: string }>(
  existing: readonly RediscoverItemShape<T>[],
  incoming: readonly RediscoverItemShape<T>[],
  excludeIds: Iterable<string> = [],
): { items: RediscoverItemShape<T>[]; added: number } {
  const seen = new Set<string>(excludeIds);
  for (const item of existing) {
    if (item?.resource?.id) seen.add(item.resource.id);
  }
  const items = existing.map((item) => ({
    resource: item.resource,
    reason: asRediscoverReason(item.reason),
  }));
  let added = 0;
  for (const item of incoming) {
    const resource = item?.resource;
    const id = resource?.id;
    if (!resource || !id) continue;
    if (resource.status === "archived" || seen.has(id)) continue;
    seen.add(id);
    items.push({ resource, reason: asRediscoverReason(item.reason) });
    added += 1;
  }
  return { items, added };
}
