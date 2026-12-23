import { toAIErrorInfo } from "@/lib/ai/errors";
import { utcDayEndExclusive, utcDayStart } from "@/features/search/params";
import { getSemanticAvailability } from "@/lib/embeddings/readiness";
import { isMissingEmbeddingStorageError } from "@/lib/embeddings/status-utils";
import type { EmbeddingConfig, EmbeddingSettingsSummary } from "@/lib/embeddings/types";
import {
  SEARCH_PAGE_SIZE,
  type SearchInput,
  type SearchNotice,
  type SearchResponse,
} from "@/features/search/types";
import type { ResourceListResult } from "@/features/library/types";
import type { Resource } from "@/types";

export interface SearchRankingArgs {
  query: string;
  type: string | null;
  collectionId: string | null;
  tagId: string | null;
  favoritesOnly: boolean;
  status: string;
  savedFrom: string | null;
  savedTo: string | null;
  sort: string;
  limit: number;
  offset: number;
}

export interface SearchSemanticArgs extends SearchRankingArgs {
  queryEmbedding: string;
  provider: string;
  model: string;
  embeddingVersion: number;
}

export interface SearchHybridArgs extends SearchRankingArgs {
  queryEmbedding: string;
  provider: string;
  model: string;
  embeddingVersion: number;
}

export interface SearchCoreDeps {
  keyword(args: SearchRankingArgs): Promise<unknown>;
  semantic(args: SearchSemanticArgs): Promise<unknown>;
  hybrid(args: SearchHybridArgs): Promise<unknown>;
  getQueryEmbedding(query: string, config: EmbeddingConfig): Promise<string>;
  loadEmbeddingSettings(): Promise<EmbeddingSettingsSummary>;
  hydrateResources(ids: string[]): Promise<Resource[]>;
  fallbackKeyword(input: SearchInput): Promise<ResourceListResult>;
}

const STORAGE_NOTICE: SearchNotice = {
  code: "storage_not_ready",
  message:
    "Full-text, semantic and hybrid search need the Phase 5 database migration. Basic keyword search is in use until it is applied.",
};

export interface ParsedRankingRows {
  rows: { resourceId: string; score: number }[];
  total: number;
}

function toCount(value: unknown): number {
  const parsed = typeof value === "number" ? value : Number(value ?? 0);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : 0;
}

/** Validates and deduplicates id/score rows returned by a search RPC. */
export function parseSearchRpcRows(data: unknown): ParsedRankingRows {
  if (!Array.isArray(data)) return { rows: [], total: 0 };
  const seen = new Set<string>();
  const rows: { resourceId: string; score: number }[] = [];
  let total = 0;
  for (const raw of data) {
    if (typeof raw !== "object" || raw === null) continue;
    const row = raw as { resource_id?: unknown; score?: unknown; total_count?: unknown };
    if (typeof row.resource_id !== "string" || row.resource_id.length === 0) continue;
    if (total === 0) total = toCount(row.total_count);
    if (seen.has(row.resource_id)) continue;
    seen.add(row.resource_id);
    const score = typeof row.score === "number" && Number.isFinite(row.score) ? row.score : 0;
    rows.push({ resourceId: row.resource_id, score });
  }
  return { rows, total };
}

function clampOffset(value: number | undefined): number {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) && parsed > 0 ? Math.min(100_000, Math.floor(parsed)) : 0;
}

function clampLimit(value: number | undefined): number {
  const parsed = Number(value ?? SEARCH_PAGE_SIZE);
  return Number.isFinite(parsed) && parsed > 0
    ? Math.min(48, Math.max(1, Math.floor(parsed)))
    : SEARCH_PAGE_SIZE;
}

function buildRankingArgs(input: SearchInput, offset: number, limit: number): SearchRankingArgs {
  const filters = input.filters;
  return {
    query: input.query.trim(),
    type: filters.type === "all" ? null : filters.type,
    collectionId: filters.collectionId === "all" ? null : filters.collectionId,
    tagId: filters.tagId === "all" ? null : filters.tagId,
    favoritesOnly: Boolean(filters.favoritesOnly),
    status: filters.status,
    savedFrom: utcDayStart(filters.savedFrom),
    savedTo: utcDayEndExclusive(filters.savedTo),
    sort: filters.sort,
    limit,
    offset,
  };
}

function asErrorLike(error: unknown): { code?: string | null; message?: string | null } {
  if (typeof error === "object" && error !== null) {
    const record = error as { code?: unknown; message?: unknown };
    return {
      code: typeof record.code === "string" ? record.code : null,
      message: typeof record.message === "string" ? record.message : null,
    };
  }
  return { code: null, message: typeof error === "string" ? error : null };
}

function partialEmbeddingNotice(summary: EmbeddingSettingsSummary): SearchNotice | null {
  const { status } = summary;
  if (status.totalCount === 0 || status.readyCount >= status.totalCount) return null;
  const remaining = Math.max(0, status.totalCount - status.readyCount);
  return {
    code: "partial_embeddings",
    message: `Semantic search covers ${status.readyCount} of ${status.totalCount} resources. ${remaining} are still being prepared or failed and will be included as they finish.`,
  };
}

async function hydrateResponse(
  data: unknown,
  input: SearchInput,
  deps: SearchCoreDeps,
  meta: {
    appliedMode: SearchResponse["appliedMode"];
    semanticApplied: boolean;
    notice: SearchNotice | null;
    offset: number;
    limit: number;
  },
): Promise<SearchResponse> {
  const parsed = parseSearchRpcRows(data);
  const ids = parsed.rows.map((row) => row.resourceId);
  const hydrated = ids.length > 0 ? await deps.hydrateResources(ids) : [];
  const byId = new Map(hydrated.map((resource) => [resource.id, resource]));
  const resources = ids
    .map((id) => byId.get(id))
    .filter((resource): resource is Resource => Boolean(resource));
  const total = Math.max(parsed.total, meta.offset + resources.length);
  return {
    resources,
    total,
    mode: input.mode,
    appliedMode: meta.appliedMode,
    semanticApplied: meta.semanticApplied,
    notice: meta.notice,
    offset: meta.offset,
    limit: meta.limit,
  };
}

async function legacyKeywordFallback(
  input: SearchInput,
  deps: SearchCoreDeps,
  meta: { offset: number; limit: number },
  notice: SearchNotice,
): Promise<SearchResponse> {
  const fallback = await deps.fallbackKeyword(input);
  return {
    resources: fallback.resources,
    total: fallback.total,
    mode: input.mode,
    appliedMode: "keyword",
    semanticApplied: false,
    notice,
    offset: meta.offset,
    limit: meta.limit,
  };
}

async function runKeyword(
  input: SearchInput,
  deps: SearchCoreDeps,
  meta: { offset: number; limit: number },
  notice: SearchNotice | null,
): Promise<SearchResponse> {
  try {
    const data = await deps.keyword(buildRankingArgs(input, meta.offset, meta.limit));
    return hydrateResponse(data, input, deps, {
      appliedMode: "keyword",
      semanticApplied: false,
      notice,
      offset: meta.offset,
      limit: meta.limit,
    });
  } catch (error) {
    if (isMissingEmbeddingStorageError(asErrorLike(error))) {
      return legacyKeywordFallback(input, deps, meta, STORAGE_NOTICE);
    }
    throw error;
  }
}

async function runSemantic(
  input: SearchInput,
  deps: SearchCoreDeps,
  meta: { offset: number; limit: number },
): Promise<SearchResponse> {
  const summary = await deps.loadEmbeddingSettings();
  const availability = getSemanticAvailability(summary);
  if (!availability.available || !summary.config) {
    return runKeyword(input, deps, meta, {
      code: availability.code,
      message: availability.message,
    });
  }
  const config = summary.config;

  let queryEmbedding: string;
  try {
    queryEmbedding = await deps.getQueryEmbedding(input.query, config);
  } catch (error) {
    const info = toAIErrorInfo(error);
    return runKeyword(input, deps, meta, {
      code: info.code,
      message: `${info.message} Showing keyword results instead.`,
    });
  }

  try {
    const data = await deps.semantic({
      ...buildRankingArgs(input, meta.offset, meta.limit),
      queryEmbedding,
      provider: config.provider,
      model: config.model,
      embeddingVersion: config.embeddingVersion,
    });
    return hydrateResponse(data, input, deps, {
      appliedMode: "semantic",
      semanticApplied: true,
      notice: partialEmbeddingNotice(summary),
      offset: meta.offset,
      limit: meta.limit,
    });
  } catch (error) {
    if (isMissingEmbeddingStorageError(asErrorLike(error))) {
      return legacyKeywordFallback(input, deps, meta, STORAGE_NOTICE);
    }
    throw error;
  }
}

async function runHybrid(
  input: SearchInput,
  deps: SearchCoreDeps,
  meta: { offset: number; limit: number },
): Promise<SearchResponse> {
  const summary = await deps.loadEmbeddingSettings();
  const availability = getSemanticAvailability(summary);
  if (!availability.available || !summary.config) {
    return runKeyword(input, deps, meta, {
      code: availability.code,
      message: availability.message,
    });
  }
  const config = summary.config;

  let queryEmbedding: string;
  try {
    queryEmbedding = await deps.getQueryEmbedding(input.query, config);
  } catch (error) {
    const info = toAIErrorInfo(error);
    return runKeyword(input, deps, meta, {
      code: info.code,
      message: `${info.message} Showing keyword results instead.`,
    });
  }

  try {
    const data = await deps.hybrid({
      ...buildRankingArgs(input, meta.offset, meta.limit),
      queryEmbedding,
      provider: config.provider,
      model: config.model,
      embeddingVersion: config.embeddingVersion,
    });
    return hydrateResponse(data, input, deps, {
      appliedMode: "hybrid",
      semanticApplied: true,
      notice: partialEmbeddingNotice(summary),
      offset: meta.offset,
      limit: meta.limit,
    });
  } catch (error) {
    if (isMissingEmbeddingStorageError(asErrorLike(error))) {
      return legacyKeywordFallback(input, deps, meta, STORAGE_NOTICE);
    }
    throw error;
  }
}

/**
 * Runs keyword, semantic or hybrid search with graceful degradation.
 *
 * - Semantic/hybrid fall back to keyword ranking when embeddings, credentials,
 *   server encryption or ready vectors are missing or when the query embedding
 *   call fails. The response reports the mode actually applied and a safe
 *   notice explaining the fallback.
 * - When the Phase 5 RPCs are not installed, keyword search uses the existing
 *   RLS resource query so the page keeps working before the migration is
 *   applied.
 * - Only resource ids/scores come back from Postgres; resource fields are
 *   hydrated with the caller's RLS-scoped client in a single query.
 */
export async function runSearch(input: SearchInput, deps: SearchCoreDeps): Promise<SearchResponse> {
  const offset = clampOffset(input.offset);
  const limit = clampLimit(input.limit);
  const query = input.query.trim();
  const normalized: SearchInput = {
    ...input,
    query,
    filters: {
      ...input.filters,
      savedFrom: input.filters.savedFrom ?? null,
      savedTo: input.filters.savedTo ?? null,
    },
    offset,
    limit,
  };
  const meta = { offset, limit };

  if (!query) {
    return {
      resources: [],
      total: 0,
      mode: input.mode,
      appliedMode: "keyword",
      semanticApplied: false,
      notice: null,
      offset,
      limit,
    };
  }

  switch (input.mode) {
    case "keyword":
      return runKeyword(normalized, deps, meta, null);
    case "semantic":
      return runSemantic(normalized, deps, meta);
    case "hybrid":
    default:
      return runHybrid(normalized, deps, meta);
  }
}
