import {
  SEARCH_MODES,
  SEARCH_PAGE_SIZE,
  SEARCH_QUERY_MAX_LENGTH,
  SEARCH_RESOURCE_TYPES,
  SEARCH_SORTS,
  SEARCH_STATUS_FILTERS,
  type SearchFilters,
  type SearchMode,
  type SearchSort,
  type SearchStatusFilter,
} from "@/features/search/types";
import type { ResourceType } from "@/types";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE_ONLY_RE = /^\d{4}-\d{2}-\d{2}$/;

export { SEARCH_PAGE_SIZE };

/** Cookie used to remember the last search mode across visits without a URL param. */
export const SEARCH_MODE_COOKIE = "mindvault_search_mode";

export function isSearchMode(value: unknown): value is SearchMode {
  return typeof value === "string" && (SEARCH_MODES as readonly string[]).includes(value);
}

export interface ParsedSearchState {
  query: string;
  mode: SearchMode;
  filters: SearchFilters;
}

function first(value: string | string[] | undefined): string {
  const raw = Array.isArray(value) ? value[0] : value;
  return raw ?? "";
}

export function isValidDateOnly(value: unknown): value is string {
  if (typeof value !== "string" || !DATE_ONLY_RE.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
  );
}

export function isValidUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_RE.test(value);
}

export function createDefaultSearchFilters(): SearchFilters {
  return {
    type: "all",
    collectionId: "all",
    tagId: "all",
    favoritesOnly: false,
    status: "all",
    sort: "relevance",
    savedFrom: null,
    savedTo: null,
  };
}

function parseType(raw: string): ResourceType | "all" {
  return (SEARCH_RESOURCE_TYPES as readonly string[]).includes(raw) ? (raw as ResourceType) : "all";
}

function parseMode(raw: string): SearchMode {
  return isSearchMode(raw) ? raw : "hybrid";
}

function parseStatus(raw: string): SearchStatusFilter {
  return (SEARCH_STATUS_FILTERS as readonly string[]).includes(raw)
    ? (raw as SearchStatusFilter)
    : "all";
}

function parseSort(raw: string): SearchSort {
  return (SEARCH_SORTS as readonly string[]).includes(raw) ? (raw as SearchSort) : "relevance";
}

function parseDate(raw: string): string | null {
  return isValidDateOnly(raw) ? raw : null;
}

/**
 * Parses and sanitizes /search URL parameters. Unknown, malformed or stale
 * values fall back to safe defaults instead of causing errors or queries with
 * untrusted identifiers. Reversed date ranges are normalized by swapping.
 */
export function parseSearchUrlParams(
  params: Record<string, string | string[] | undefined>,
): ParsedSearchState {
  const query = first(params.q).trim().slice(0, SEARCH_QUERY_MAX_LENGTH);
  const mode = parseMode(first(params.mode));
  const type = parseType(first(params.type));

  const collectionRaw = first(params.collection);
  const collectionId = isValidUuid(collectionRaw) ? collectionRaw : "all";

  const tagRaw = first(params.tag);
  const tagId = isValidUuid(tagRaw) ? tagRaw : "all";

  const favoritesOnly = first(params.favorite) === "1";
  const status = parseStatus(first(params.status));
  const sort = parseSort(first(params.sort));

  let savedFrom = parseDate(first(params.from));
  let savedTo = parseDate(first(params.to));
  if (savedFrom && savedTo && savedFrom > savedTo) {
    [savedFrom, savedTo] = [savedTo, savedFrom];
  }

  return {
    query,
    mode,
    filters: {
      type,
      collectionId,
      tagId,
      favoritesOnly,
      status,
      sort,
      savedFrom,
      savedTo,
    },
  };
}

/** Builds the canonical /search URL, omitting default values. */
export function buildSearchUrl(query: string, mode: SearchMode, filters: SearchFilters): string {
  const params = new URLSearchParams();
  const trimmed = query.trim();
  if (trimmed) params.set("q", trimmed);
  if (mode !== "hybrid") params.set("mode", mode);
  if (filters.type !== "all") params.set("type", filters.type);
  if (filters.collectionId !== "all") params.set("collection", filters.collectionId);
  if (filters.tagId !== "all") params.set("tag", filters.tagId);
  if (filters.favoritesOnly) params.set("favorite", "1");
  if (filters.status !== "all") params.set("status", filters.status);
  if (filters.sort !== "relevance") params.set("sort", filters.sort);
  if (filters.savedFrom) params.set("from", filters.savedFrom);
  if (filters.savedTo) params.set("to", filters.savedTo);
  const search = params.toString();
  return search ? `/search?${search}` : "/search";
}

/** Parses a URL query string (with or without leading "?") into search state. */
export function parseSearchQueryString(search: string): ParsedSearchState {
  const params = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  const record: Record<string, string> = {};
  params.forEach((value, key) => {
    if (!(key in record)) record[key] = value;
  });
  return parseSearchUrlParams(record);
}

/** Inclusive UTC day start for a validated YYYY-MM-DD date, as ISO text. */
export function utcDayStart(date: string | null): string | null {
  return date && isValidDateOnly(date) ? `${date}T00:00:00.000Z` : null;
}

/**
 * Exclusive UTC upper bound for a validated YYYY-MM-DD date (the start of the
 * following day), as ISO text. Used with `saved_at < p_saved_to` so the whole
 * selected day is included.
 */
export function utcDayEndExclusive(date: string | null): string | null {
  if (!date || !isValidDateOnly(date)) return null;
  const [year, month, day] = date.split("-").map(Number);
  const next = new Date(Date.UTC(year, month - 1, day + 1));
  return next.toISOString();
}

/** Canonical signature used to detect real server-side navigation changes. */
export function searchStateSignature(
  query: string,
  mode: SearchMode,
  filters: SearchFilters,
): string {
  return buildSearchUrl(query, mode, filters);
}
