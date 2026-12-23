/**
 * Core MindVault domain types.
 * These mirror the database tables in supabase/migrations so rows map directly.
 */

export type ResourceType = "video" | "reel" | "article" | "pdf" | "book" | "course";

export type Platform = "youtube" | "instagram" | "website" | "whatsapp" | "document" | "book";

export type ResourceStatus = "unread" | "learning" | "completed" | "archived";

export type CaptureSource = "manual" | "quick_save" | "share_target" | "paste";

export type ExtractionStatus =
  "not_requested" | "pending" | "processing" | "ready" | "failed" | "skipped";

export type EnrichmentStatus =
  "not_requested" | "waiting_for_ai" | "queued" | "processing" | "ready" | "failed";

export interface Resource {
  id: string;
  title: string;
  description: string;
  url: string;
  platform: Platform;
  type: ResourceType;
  /** First assigned collection, kept for quick display. */
  collectionId: string | null;
  /** All collections this resource belongs to. */
  collectionIds: string[];
  tags: string[];
  /** ISO 8601 timestamp. */
  savedAt: string;
  /** ISO 8601 timestamp. */
  updatedAt: string;
  favorite: boolean;
  status: ResourceStatus;
  /** Derived from the status only: 100 for completed, 0 otherwise. */
  progress: number;
  /** Local asset path, or null when no thumbnail is available. */
  thumbnail: string | null;
  /** AI-generated summary, or null until enrichment completes. */
  aiSummary: string | null;
  captureSource: CaptureSource;
  enrichmentStatus: EnrichmentStatus;
  enrichmentErrorCode: string | null;
  extractionStatus: ExtractionStatus;
  extractionErrorCode: string | null;
  titleLocked: boolean;
  descriptionLocked: boolean;
  typeLocked: boolean;
  tagsLocked: boolean;
  collectionsLocked: boolean;
}

export type CollectionIconKey =
  "code" | "sparkles" | "lightbulb" | "palette" | "book" | "briefcase" | "video" | "brain";

export type CollectionColorKey = "indigo" | "violet" | "emerald" | "amber" | "rose" | "sky";

export interface Collection {
  id: string;
  name: string;
  description: string;
  icon: CollectionIconKey;
  color: CollectionColorKey;
  parentId: string | null;
  /** ISO 8601 timestamp. */
  updatedAt: string;
}

export interface Tag {
  id: string;
  name: string;
}

export interface RecentSearch {
  id: string;
  query: string;
  searchedAt: string;
}

/** Signed-in user shown in the application shell. */
export interface AppUser {
  id: string;
  email: string;
  displayName: string;
  avatarUrl: string | null;
}

export interface ResourceQuery {
  /** Free-text keyword search over title, description and URL. */
  text?: string;
  type?: ResourceType | "all";
  collectionId?: string | "all";
  favoritesOnly?: boolean;
  status?: ResourceStatus | "all";
}

/** Result of the pure in-memory keyword helper. Phase 5 `/search` uses the server search response types in `src/features/search/types.ts`. */
export interface SearchResult {
  resources: Resource[];
  mode: "keyword";
  total: number;
}
