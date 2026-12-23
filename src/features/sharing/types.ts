import type { Platform, ResourceType } from "@/types";

export interface ResourceShareSummary {
  id: string;
  resourceId: string;
  expiresAt: string | null;
  revokedAt: string | null;
  createdAt: string;
}

export interface SharedLinkListItem extends ResourceShareSummary {
  resourceTitle: string;
}

export interface PublicSharedResource {
  title: string;
  url: string;
  description: string | null;
  type: ResourceType;
  platform: Platform | null;
}

export interface CreatedShareResult {
  id: string;
  /** App-relative public path containing the one-time raw token. */
  sharePath: string;
  expiresAt: string | null;
  createdAt: string;
}
