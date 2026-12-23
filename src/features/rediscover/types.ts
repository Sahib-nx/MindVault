import type { Resource } from "@/types";
import type { RediscoverReason, RediscoverSection } from "./ranking";

export interface RediscoverItem {
  resource: Resource;
  reason: RediscoverReason;
}

export interface RediscoverSectionData {
  section: RediscoverSection;
  items: RediscoverItem[];
  /** Raw offset for the next bounded page, independent of dedupe filtering. */
  nextOffset: number;
  hasMore: boolean;
}

export interface RediscoverResult {
  sections: RediscoverSectionData[];
  items: RediscoverItem[];
  storageReady: boolean;
}

export interface LoadMoreRediscoveryInput {
  section: RediscoverSection;
  offset: number;
  limit?: number;
  excludeIds?: string[];
}

export interface LoadMoreRediscoveryResult {
  items: RediscoverItem[];
  nextOffset: number;
  hasMore: boolean;
  storageReady: boolean;
}
