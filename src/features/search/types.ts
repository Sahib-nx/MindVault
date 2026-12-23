import type { Resource, ResourceStatus, ResourceType } from "@/types";

export const SEARCH_MODES = ["keyword", "semantic", "hybrid"] as const;
export type SearchMode = (typeof SEARCH_MODES)[number];

export const SEARCH_SORTS = ["relevance", "newest", "oldest", "updated", "title"] as const;
export type SearchSort = (typeof SEARCH_SORTS)[number];

/** "all" means all active (non-archived) resources, matching the library UI. */
export const SEARCH_STATUS_FILTERS = [
  "all",
  "unread",
  "learning",
  "completed",
  "archived",
] as const;
export type SearchStatusFilter = (typeof SEARCH_STATUS_FILTERS)[number];

export const SEARCH_RESOURCE_TYPES = ["video", "reel", "article", "pdf", "book", "course"] as const;

export const SEARCH_PAGE_SIZE = 24;
export const SEARCH_QUERY_MAX_LENGTH = 200;

export interface SearchFilters {
  type: ResourceType | "all";
  collectionId: string | "all";
  tagId: string | "all";
  favoritesOnly: boolean;
  status: SearchStatusFilter;
  sort: SearchSort;
  /** Inclusive UTC calendar date (YYYY-MM-DD), or null. */
  savedFrom: string | null;
  /** Inclusive UTC calendar date (YYYY-MM-DD), or null. */
  savedTo: string | null;
}

export interface SearchInput {
  query: string;
  mode: SearchMode;
  filters: SearchFilters;
  offset?: number;
  limit?: number;
}

export interface SearchNotice {
  code: string;
  message: string;
}

export interface SearchResponse {
  resources: Resource[];
  total: number;
  mode: SearchMode;
  /** Mode whose ranking actually produced the results. */
  appliedMode: "keyword" | "semantic" | "hybrid";
  semanticApplied: boolean;
  notice: SearchNotice | null;
  offset: number;
  limit: number;
}

export type SearchActionErrorCode =
  "auth" | "invalid" | "rate_limited" | "database_error" | "storage_not_ready" | "unknown_error";

export interface SearchActionResult<T = null> {
  ok: boolean;
  data?: T;
  error?: string;
  code?: SearchActionErrorCode;
}

export type SearchStatusValue = ResourceStatus;
