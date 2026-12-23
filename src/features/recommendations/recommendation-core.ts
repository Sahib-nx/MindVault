import {
  rankRecommendations,
  type RecommendationCandidate,
  type RecommendationReason,
  type ResourceSignals,
} from "@/features/rediscover/ranking";
import type { Resource } from "@/types";

import type { Recommendation, RecommendationResult } from "./types";

/**
 * Dependency-injected recommendation orchestration.
 *
 * This module has no server-only imports so the ranking, fallback and
 * explanation rules can be unit-tested with fake database helpers. No AI
 * provider call happens anywhere here: embeddings are only compared when
 * vectors already exist for the active provider's space.
 */

export interface RecommendationRow {
  recommended_resource_id: string;
  match_reason: string;
}

export interface EmbeddingContextValues {
  provider: string | null;
  model: string | null;
  embeddingVersion: number | null;
}

export interface RecommendationRpcResult {
  rows: RecommendationRow[];
  error?: { code?: string | null; message?: string | null } | null;
}

export interface RecommendRelatedInput {
  resourceId: string;
  provider: string | null;
  model: string | null;
  embeddingVersion: number | null;
  limit: number;
}

export interface RecommendationCoreDeps {
  loadEmbeddingContext(): Promise<EmbeddingContextValues>;
  loadSeedIds(): Promise<string[]>;
  recommendRelated(input: RecommendRelatedInput): Promise<RecommendationRpcResult>;
  hydrateResources(ids: string[]): Promise<Resource[]>;
}

export interface RelatedRecommendationDeps {
  loadEmbeddingContext(): Promise<EmbeddingContextValues>;
  recommendRelated(input: RecommendRelatedInput): Promise<RecommendationRpcResult>;
  hydrateResources(ids: string[]): Promise<Resource[]>;
}

const EMPTY_CONTEXT: EmbeddingContextValues = {
  provider: null,
  model: null,
  embeddingVersion: null,
};

export function isMissingRecommendationStorage(
  error:
    | {
        code?: string | null;
        message?: string | null;
      }
    | null
    | undefined,
): boolean {
  const code = error?.code ?? "";
  const message = (error?.message ?? "").toLowerCase();
  return (
    code === "42883" ||
    code === "42P01" ||
    code === "PGRST202" ||
    message.includes("could not find the function") ||
    message.includes("does not exist")
  );
}

function asReason(value: string): RecommendationReason {
  return value === "similar_content" ? "similar_content" : "shared_metadata";
}

function resourceToSignals(resource: Resource): ResourceSignals {
  return {
    id: resource.id,
    title: resource.title,
    status: resource.status,
    type: resource.type,
    tags: resource.tags,
    collectionIds: resource.collectionIds,
  };
}

function emptySignals(id: string): ResourceSignals {
  return {
    id,
    title: "this resource",
    status: "unread",
    type: "",
    tags: [],
    collectionIds: [],
  };
}

/**
 * Embedding configuration only describes the active provider's ready vector
 * space. No provider call is made here; a missing provider, missing key or
 * settings read failure simply falls back to metadata recommendations.
 */
export async function loadEmbeddingContextSafely(
  loader: () => Promise<EmbeddingContextValues>,
): Promise<EmbeddingContextValues> {
  try {
    const context = await loader();
    if (!context) return { ...EMPTY_CONTEXT };
    return {
      provider: context.provider ?? null,
      model: context.model ?? null,
      embeddingVersion:
        typeof context.embeddingVersion === "number" ? context.embeddingVersion : null,
    };
  } catch {
    return { ...EMPTY_CONTEXT };
  }
}

function clampLimit(value: number, fallback: number): number {
  const numeric = Number.isFinite(value) ? Math.floor(value) : fallback;
  return Math.min(12, Math.max(1, numeric));
}

/**
 * Related resources for one owned resource.
 *
 * Uses the ACTIVE provider's embedding space when the source resource already
 * has a ready vector. Otherwise it falls back to shared tags, collections and
 * type. No provider call is made, so opening a page never costs money, and no
 * vectors from another provider are ever compared. Dismissed or recently
 * revisited candidates are filtered by the database helper.
 */
export async function buildRelatedRecommendations(
  deps: RelatedRecommendationDeps,
  resourceId: string,
  limit = 6,
): Promise<RecommendationResult> {
  const safeLimit = clampLimit(limit, 6);
  const context = await loadEmbeddingContextSafely(() => deps.loadEmbeddingContext());

  const { rows, error } = await deps.recommendRelated({
    resourceId,
    provider: context.provider,
    model: context.model,
    embeddingVersion: context.embeddingVersion,
    limit: safeLimit,
  });

  if (error) {
    if (isMissingRecommendationStorage(error)) {
      return { items: [], storageReady: false, usedEmbeddings: false };
    }
    throw new Error(`getRelatedResources failed: ${error.message ?? "unknown error"}`);
  }
  if (rows.length === 0) {
    return { items: [], storageReady: true, usedEmbeddings: false };
  }

  // Hydrate the source together with candidates in one bounded query so
  // explanations can name real shared tags, collections and type.
  const resources = await deps.hydrateResources([
    ...rows.map((row) => row.recommended_resource_id),
    resourceId,
  ]);
  const byId = new Map(resources.map((resource) => [resource.id, resource]));
  const source = byId.get(resourceId);
  const sourceSignals = source ? resourceToSignals(source) : emptySignals(resourceId);

  const candidates: RecommendationCandidate<Resource>[] = [];
  rows.forEach((row, index) => {
    const resource = byId.get(row.recommended_resource_id);
    if (!resource) return;
    candidates.push({
      resource,
      seed: sourceSignals,
      seedId: resourceId,
      reason: asReason(row.match_reason),
      order: index,
    });
  });

  const ranked = rankRecommendations(candidates, {
    limit: safeLimit,
    excludeIds: [resourceId],
  });
  const items: Recommendation[] = ranked.map((item) => ({
    resource: item.resource,
    reason: item.reason,
    explanation: item.explanation,
  }));

  return {
    items,
    storageReady: true,
    usedEmbeddings: items.some((item) => item.reason === "similar_content"),
  };
}

/**
 * Personalized recommendations for the Rediscover page and Overview preview.
 *
 * Seeds come from real library signals (favourite, in progress, newest save).
 * Each seed calls the existing related-resource helper; the active embedding
 * space is reused only when its vectors are already ready, otherwise shared
 * tags/collections/type are used. No AI provider is called, no full library is
 * uploaded, and missing credentials never block the page.
 */
export async function buildPersonalizedRecommendations(
  deps: RecommendationCoreDeps,
  limit = 4,
): Promise<RecommendationResult> {
  const safeLimit = clampLimit(limit, 4);
  const context = await loadEmbeddingContextSafely(() => deps.loadEmbeddingContext());

  const seedIds = Array.from(new Set((await deps.loadSeedIds()).filter(Boolean))).slice(0, 2);
  if (seedIds.length === 0) {
    return { items: [], storageReady: true, usedEmbeddings: false };
  }

  const perSeedLimit = Math.min(6, Math.max(2, safeLimit));
  const results = await Promise.all(
    seedIds.map((seedId) =>
      deps.recommendRelated({
        resourceId: seedId,
        provider: context.provider,
        model: context.model,
        embeddingVersion: context.embeddingVersion,
        limit: perSeedLimit,
      }),
    ),
  );

  if (results.some((result) => result.error && isMissingRecommendationStorage(result.error))) {
    return { items: [], storageReady: false, usedEmbeddings: false };
  }
  const firstError = results.find((result) => result.error)?.error;
  if (firstError) {
    throw new Error(
      `getPersonalizedRecommendations failed: ${firstError.message ?? "unknown error"}`,
    );
  }

  const candidateRows: Array<{ row: RecommendationRow; seedId: string; order: number }> = [];
  results.forEach((result, seedIndex) => {
    result.rows.forEach((row, rowIndex) => {
      if (row?.recommended_resource_id) {
        candidateRows.push({
          row,
          seedId: seedIds[seedIndex],
          order: seedIndex * 100 + rowIndex,
        });
      }
    });
  });
  if (candidateRows.length === 0) {
    return { items: [], storageReady: true, usedEmbeddings: false };
  }

  const resources = await deps.hydrateResources(
    Array.from(
      new Set([
        ...candidateRows.map((candidate) => candidate.row.recommended_resource_id),
        ...seedIds,
      ]),
    ),
  );
  const byId = new Map(resources.map((resource) => [resource.id, resource]));

  const candidates: RecommendationCandidate<Resource>[] = [];
  for (const { row, seedId, order } of candidateRows) {
    const resource = byId.get(row.recommended_resource_id);
    const seed = byId.get(seedId);
    if (!resource || !seed) continue;
    candidates.push({
      resource,
      seed: resourceToSignals(seed),
      seedId,
      reason: asReason(row.match_reason),
      order,
    });
  }

  const ranked = rankRecommendations(candidates, {
    limit: safeLimit,
    excludeIds: seedIds,
  });
  const items: Recommendation[] = ranked.map((item) => ({
    resource: item.resource,
    reason: item.reason,
    explanation: item.explanation,
  }));

  return {
    items,
    storageReady: true,
    usedEmbeddings: items.some((item) => item.reason === "similar_content"),
  };
}
