import "server-only";

import { createClient } from "@/lib/supabase/server";
import { getResourcesByIds } from "@/features/library/queries";
import {
  buildMoreRediscoveryFromDeps,
  buildRediscoveryFeedFromDeps,
  clampRediscoveryLimit,
  parseRediscoverRows,
  REDISCOVERY_DEFAULT_LIMITS,
  type RediscoveryCoreDeps,
  type RediscoveryRpcResult,
} from "@/features/rediscover/rediscovery-core";
import type { RediscoverSection } from "@/features/rediscover/ranking";
import type {
  LoadMoreRediscoveryInput,
  LoadMoreRediscoveryResult,
  RediscoverResult,
} from "@/features/rediscover/types";

export type {
  LoadMoreRediscoveryInput,
  LoadMoreRediscoveryResult,
  RediscoverItem,
  RediscoverResult,
  RediscoverSectionData,
} from "@/features/rediscover/types";
export type { RediscoverReason, RediscoverSection } from "@/features/rediscover/ranking";
export { REDISCOVER_REASON_LABELS } from "@/features/rediscover/labels";
export type { GetRediscoveryFeedOptions } from "@/features/rediscover/rediscovery-core";

type Supabase = Awaited<ReturnType<typeof createClient>>;

function createCoreDeps(supabase: Supabase): RediscoveryCoreDeps {
  const feedSection = async (input: {
    section: RediscoverSection;
    limit: number;
    offset: number;
  }): Promise<RediscoveryRpcResult> => {
    const { data, error } = await supabase.rpc("get_rediscovery_feed", {
      p_section: input.section,
      p_limit: input.limit,
      p_offset: input.offset,
    });
    return {
      rows: parseRediscoverRows(data),
      error: error ? { code: error.code, message: error.message } : null,
    };
  };

  const legacyRediscover = async (input: { limit: number }): Promise<RediscoveryRpcResult> => {
    const { data, error } = await supabase.rpc("rediscover_resources", {
      p_limit: input.limit,
    });
    return {
      rows: parseRediscoverRows(data),
      error: error ? { code: error.code, message: error.message } : null,
    };
  };

  return {
    feedSection,
    legacyRediscover,
    hydrateResources: (ids) => getResourcesByIds(ids, supabase),
  };
}

/**
 * Loads bounded, owner-scoped rediscovery sections in parallel.
 *
 * Each section is one SQL RPC with a clamped limit; all returned ids are
 * hydrated in a single bounded query. Duplicate resources across sections are
 * suppressed in a deterministic priority order by buildRediscoveryFeed.
 */
export async function getRediscoveryFeed(
  options: import("@/features/rediscover/rediscovery-core").GetRediscoveryFeedOptions = {},
): Promise<RediscoverResult> {
  const supabase = await createClient();
  const { data: claims } = await supabase.auth.getClaims();
  const userId = claims?.claims?.sub;
  if (!userId) return { sections: [], items: [], storageReady: false };

  return buildRediscoveryFeedFromDeps(createCoreDeps(supabase), options);
}

/**
 * Older resources worth revisiting (compatibility helper).
 */
export async function getRediscoverItems(limit = 12): Promise<RediscoverResult> {
  return getRediscoveryFeed({
    sections: ["forgotten"],
    limits: { forgotten: clampRediscoveryLimit(limit, 12) },
  });
}

/**
 * Small, failure-tolerant preview for the Overview dashboard. Library access
 * must keep working when rediscovery storage is missing or temporarily down.
 */
export async function getRediscoveryPreview(limit = 3): Promise<RediscoverResult> {
  const safeLimit = Math.min(6, Math.max(1, Math.floor(limit)));
  try {
    const result = await getRediscoveryFeed({
      sections: ["forgotten", "recent_unexplored", "continue_learning"],
      limits: {
        forgotten: safeLimit,
        recent_unexplored: Math.min(3, safeLimit),
        continue_learning: Math.min(3, safeLimit),
      },
    });
    return { ...result, items: result.items.slice(0, safeLimit) };
  } catch {
    return { sections: [], items: [], storageReady: false };
  }
}

/**
 * Next bounded page for one section. The raw SQL offset advances by the
 * number of rows returned, while already-shown ids are filtered out in
 * memory, so duplicate suppression never skips unseen rows.
 */
export async function loadMoreRediscovery(
  input: LoadMoreRediscoveryInput,
): Promise<LoadMoreRediscoveryResult> {
  const supabase = await createClient();
  const { data: claims } = await supabase.auth.getClaims();
  const userId = claims?.claims?.sub;
  if (!userId) {
    return { items: [], nextOffset: 0, hasMore: false, storageReady: false };
  }

  return buildMoreRediscoveryFromDeps(createCoreDeps(supabase), input);
}

export { REDISCOVERY_DEFAULT_LIMITS };
