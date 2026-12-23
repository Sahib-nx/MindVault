import {
  appendUniqueRediscoveryItems,
  asRediscoverReason,
  buildRediscoveryFeed,
  isRediscoverSection,
  REDISCOVERY_SECTIONS,
  type RediscoverReason,
  type RediscoverSection,
} from "@/features/rediscover/ranking";
import type {
  LoadMoreRediscoveryInput,
  LoadMoreRediscoveryResult,
  RediscoverItem,
  RediscoverResult,
  RediscoverSectionData,
} from "@/features/rediscover/types";
import type { Resource } from "@/types";

/**
 * Dependency-injected rediscovery feed orchestration.
 *
 * This module has no server-only imports so pagination, duplicate suppression
 * and the pre-Phase-11 fallback can be unit-tested with fake database helpers.
 */

export interface RediscoverRow {
  resource_id: string;
  match_reason: string;
}

export interface RediscoveryRpcResult {
  rows: RediscoverRow[];
  error?: { code?: string | null; message?: string | null } | null;
}

export interface RediscoveryCoreDeps {
  feedSection(input: {
    section: RediscoverSection;
    limit: number;
    offset: number;
  }): Promise<RediscoveryRpcResult>;
  legacyRediscover(input: { limit: number }): Promise<RediscoveryRpcResult>;
  hydrateResources(ids: string[]): Promise<Resource[]>;
}

export interface GetRediscoveryFeedOptions {
  sections?: readonly RediscoverSection[];
  limits?: Partial<Record<RediscoverSection, number>>;
}

export const REDISCOVERY_DEFAULT_LIMITS: Record<RediscoverSection, number> = {
  forgotten: 6,
  recent_unexplored: 4,
  continue_learning: 4,
  important: 4,
  random: 4,
};

const MAX_SECTION_LIMIT = 24;
const MAX_EXCLUDE_IDS = 48;
const MAX_OFFSET = 200;

export function clampRediscoveryLimit(value: number | undefined, fallback: number): number {
  const numeric =
    typeof value === "number" && Number.isFinite(value) ? Math.floor(value) : fallback;
  return Math.min(MAX_SECTION_LIMIT, Math.max(1, numeric));
}

export function isMissingRediscoveryStorage(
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
    code === "PGRST205" ||
    message.includes("could not find the function") ||
    message.includes("does not exist")
  );
}

export function parseRediscoverRows(data: unknown): RediscoverRow[] {
  if (!Array.isArray(data)) return [];
  return (data as unknown as RediscoverRow[]).filter(
    (row) =>
      row &&
      typeof row.resource_id === "string" &&
      row.resource_id.length > 0 &&
      typeof row.match_reason === "string",
  );
}

export function toRediscoverItems(
  rows: readonly RediscoverRow[],
  byId: Map<string, Resource>,
): RediscoverItem[] {
  const items: RediscoverItem[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    if (seen.has(row.resource_id)) continue;
    const resource = byId.get(row.resource_id);
    if (!resource || resource.status === "archived") continue;
    seen.add(row.resource_id);
    items.push({ resource, reason: asRediscoverReason(row.match_reason) });
  }
  return items;
}

/**
 * Phase 7 fallback: when only the old rediscovery helper exists, keep the
 * forgotten section useful and honestly report that feedback storage is not
 * ready yet.
 */
async function buildFallbackRediscover(
  deps: RediscoveryCoreDeps,
  limit: number,
): Promise<RediscoverResult> {
  const safeLimit = clampRediscoveryLimit(limit, REDISCOVERY_DEFAULT_LIMITS.forgotten);
  const { rows, error } = await deps.legacyRediscover({ limit: safeLimit });
  if (error) {
    if (isMissingRediscoveryStorage(error)) {
      return { sections: [], items: [], storageReady: false };
    }
    throw new Error(`getRediscoveryFeed fallback failed: ${error.message ?? "unknown error"}`);
  }
  if (rows.length === 0) {
    return { sections: [], items: [], storageReady: false };
  }

  const resources = await deps.hydrateResources(rows.map((row) => row.resource_id));
  const byId = new Map(resources.map((resource) => [resource.id, resource]));
  const rawItems = toRediscoverItems(rows, byId);
  const built = buildRediscoveryFeed<Resource>({ forgotten: rawItems });
  const items = built.items.map(({ resource, reason }) => ({ resource, reason }));
  const sections: RediscoverSectionData[] = built.sections.map((section) => ({
    section: section.section,
    items: section.items,
    nextOffset: rows.length,
    hasMore: rows.length === safeLimit,
  }));
  return { sections, items, storageReady: false };
}

/**
 * Loads bounded, owner-scoped rediscovery sections in parallel.
 *
 * Each section is one SQL RPC with a clamped limit; all returned ids are
 * hydrated in a single bounded query. Duplicate resources across sections are
 * suppressed in a deterministic priority order by buildRediscoveryFeed.
 */
export async function buildRediscoveryFeedFromDeps(
  deps: RediscoveryCoreDeps,
  options: GetRediscoveryFeedOptions = {},
): Promise<RediscoverResult> {
  const requestedSections = Array.from(
    new Set(
      (options.sections ?? REDISCOVERY_SECTIONS).filter((section): section is RediscoverSection =>
        isRediscoverSection(section),
      ),
    ),
  );
  if (requestedSections.length === 0) {
    return { sections: [], items: [], storageReady: true };
  }

  const limits = new Map<RediscoverSection, number>();
  for (const section of requestedSections) {
    limits.set(
      section,
      clampRediscoveryLimit(options.limits?.[section], REDISCOVERY_DEFAULT_LIMITS[section]),
    );
  }

  const results = await Promise.all(
    requestedSections.map((section) =>
      deps.feedSection({
        section,
        limit: limits.get(section) ?? REDISCOVERY_DEFAULT_LIMITS[section],
        offset: 0,
      }),
    ),
  );

  const firstError = results.find((result) => result.error)?.error;
  if (firstError) {
    if (isMissingRediscoveryStorage(firstError)) {
      return buildFallbackRediscover(
        deps,
        limits.get("forgotten") ?? REDISCOVERY_DEFAULT_LIMITS.forgotten,
      );
    }
    throw new Error(`getRediscoveryFeed failed: ${firstError.message ?? "unknown error"}`);
  }

  const rowsBySection = new Map<RediscoverSection, RediscoverRow[]>();
  const allIds: string[] = [];
  results.forEach((result, index) => {
    const section = requestedSections[index];
    rowsBySection.set(section, result.rows);
    for (const row of result.rows) allIds.push(row.resource_id);
  });

  if (allIds.length === 0) {
    return { sections: [], items: [], storageReady: true };
  }

  const resources = await deps.hydrateResources(Array.from(new Set(allIds)));
  const byId = new Map(resources.map((resource) => [resource.id, resource]));
  const rawBySection: Partial<Record<RediscoverSection, RediscoverItem[]>> = {};
  for (const section of requestedSections) {
    rawBySection[section] = toRediscoverItems(rowsBySection.get(section) ?? [], byId);
  }

  const built = buildRediscoveryFeed<Resource>(rawBySection);
  const sections: RediscoverSectionData[] = built.sections.map((section) => {
    const rawCount = (rowsBySection.get(section.section) ?? []).length;
    const limit = limits.get(section.section) ?? REDISCOVERY_DEFAULT_LIMITS[section.section];
    return {
      section: section.section,
      items: section.items,
      nextOffset: rawCount,
      hasMore: rawCount === limit,
    };
  });

  return {
    sections,
    items: built.items.map(({ resource, reason }) => ({ resource, reason })),
    storageReady: true,
  };
}

/**
 * Next bounded page for one section. The raw SQL offset advances by the
 * number of rows returned, while already-shown ids are filtered out in
 * memory, so duplicate suppression never skips unseen rows.
 */
export async function buildMoreRediscoveryFromDeps(
  deps: RediscoveryCoreDeps,
  input: LoadMoreRediscoveryInput,
): Promise<LoadMoreRediscoveryResult> {
  const section: RediscoverSection = isRediscoverSection(input.section)
    ? input.section
    : "forgotten";
  const safeOffset = Math.min(MAX_OFFSET, Math.max(0, Math.floor(input.offset)));
  const safeLimit = Math.min(12, Math.max(1, Math.floor(input.limit ?? 6)));
  const excludeIds = (input.excludeIds ?? [])
    .filter((id): id is string => typeof id === "string" && id.length > 0)
    .slice(0, MAX_EXCLUDE_IDS);

  const { rows, error } = await deps.feedSection({
    section,
    limit: safeLimit,
    offset: safeOffset,
  });
  if (error) {
    if (isMissingRediscoveryStorage(error)) {
      return { items: [], nextOffset: safeOffset, hasMore: false, storageReady: false };
    }
    throw new Error(`loadMoreRediscovery failed: ${error.message ?? "unknown error"}`);
  }
  if (rows.length === 0) {
    return { items: [], nextOffset: safeOffset, hasMore: false, storageReady: true };
  }

  const resources = await deps.hydrateResources(rows.map((row) => row.resource_id));
  const byId = new Map(resources.map((resource) => [resource.id, resource]));
  const rawItems = toRediscoverItems(rows, byId);
  const merged = appendUniqueRediscoveryItems([], rawItems, excludeIds);

  return {
    items: merged.items,
    nextOffset: safeOffset + rows.length,
    hasMore: rows.length === safeLimit,
    storageReady: true,
  };
}

export type { RediscoverReason };
