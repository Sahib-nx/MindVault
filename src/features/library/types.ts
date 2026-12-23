import type { Collection, Resource, ResourceStatus, ResourceType } from "@/types";

export const RESOURCE_PRESETS = [
  "all",
  "recent",
  "favorites",
  "unread",
  "learning",
  "completed",
  "archive",
] as const;
export type ResourcePreset = (typeof RESOURCE_PRESETS)[number];

export const RESOURCE_SORTS = ["newest", "oldest", "updated", "title"] as const;
export type ResourceSort = (typeof RESOURCE_SORTS)[number];

export const STATUS_FILTERS = ["active", "unread", "learning", "completed", "archived"] as const;
export type StatusFilter = (typeof STATUS_FILTERS)[number];

export interface ResourceFilters {
  preset?: ResourcePreset;
  collectionId?: string | null;
  text?: string;
  type?: ResourceType | "all";
  tagId?: string | null;
  favoritesOnly?: boolean;
  status?: StatusFilter | "all";
  sort?: ResourceSort;
}

export interface ResourceListInput {
  filters: ResourceFilters;
  offset?: number;
  limit?: number;
}

export interface ResourceListResult {
  resources: Resource[];
  total: number;
}

export interface ActionResult<T = null> {
  ok: boolean;
  data?: T;
  error?: string;
  code?: "duplicate" | "auth" | "invalid" | "not_found" | "forbidden" | "conflict";
  existing?: { id: string; title: string; url: string };
}

export interface CollectionWithCount {
  collection: Collection;
  resourceCount: number;
  childCount: number;
}

export interface CollectionDetailData {
  collection: Collection;
  children: CollectionWithCount[];
  activeCount: number;
  archivedCount: number;
  initial: ResourceListResult;
}

export interface OverviewStats {
  activeCount: number;
  archivedCount: number;
  favoritesCount: number;
  learningCount: number;
  unreadCount: number;
  collectionCount: number;
}

export interface OverviewData {
  stats: OverviewStats;
  recentlySaved: Resource[];
  continueLearning: Resource[];
  favoritePreview: Resource[];
}

export type ResourceStatusValue = ResourceStatus;
