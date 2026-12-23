import "server-only";

import {
  emptyCleanupSummary,
  processThumbnailCleanup,
  type ThumbnailCleanupSummary,
} from "@/lib/thumbnails/cleanup-core";
import { fetchThumbnailForUrl } from "@/lib/thumbnails/fetcher";
import { processThumbnailImage } from "@/lib/thumbnails/processor";
import {
  createThumbnailCleanupClient,
  createThumbnailJobClient,
  enqueueMissingThumbnails,
} from "@/lib/thumbnails/thumbnail-job-client";
import {
  THUMBNAIL_CRON_BATCH_LIMIT,
  THUMBNAIL_WORKER_BATCH_LIMIT,
  emptyThumbnailRunSummary,
  processThumbnailJobs,
  type ThumbnailJobRunSummary,
} from "@/lib/thumbnails/thumbnail-worker-core";

export type { ThumbnailJobRunSummary } from "@/lib/thumbnails/thumbnail-worker-core";
export type { ThumbnailCleanupSummary } from "@/lib/thumbnails/cleanup-core";

export interface ScheduledMaintenanceSummary {
  backfilled: number;
  thumbnails: ThumbnailJobRunSummary;
  cleanup: ThumbnailCleanupSummary;
}

/**
 * Best-effort background thumbnail processing for one verified user (`after()`
 * fast path on resource save). Never throws.
 */
export async function processThumbnailJobsForUser(
  userId: string,
  options: { limit?: number } = {},
): Promise<ThumbnailJobRunSummary> {
  if (typeof userId !== "string" || !userId.trim()) {
    return emptyThumbnailRunSummary();
  }

  try {
    return await processThumbnailJobs(
      {
        jobs: createThumbnailJobClient(),
        fetchImage: fetchThumbnailForUrl,
        processImage: processThumbnailImage,
      },
      {
        limit: options.limit ?? THUMBNAIL_WORKER_BATCH_LIMIT,
        maxLimit: 5,
        userId: userId.trim(),
      },
    );
  } catch {
    return emptyThumbnailRunSummary();
  }
}

/**
 * Autonomous cross-user maintenance run invoked by the CRON_SECRET-protected
 * scheduled worker route:
 * 1. Bounded backfill for pre-migration resources.
 * 2. Cross-user job processing (including stale-lock recovery and retries).
 * 3. Reference-aware private Storage cleanup for deleted resources/accounts.
 */
export async function runScheduledThumbnailMaintenance(
  options: { backfillLimit?: number; jobLimit?: number; cleanupLimit?: number } = {},
): Promise<ScheduledMaintenanceSummary> {
  let backfilled = 0;
  try {
    backfilled = await enqueueMissingThumbnails(options.backfillLimit ?? 15);
  } catch {
    backfilled = 0;
  }

  let thumbnails = emptyThumbnailRunSummary();
  try {
    thumbnails = await processThumbnailJobs(
      {
        jobs: createThumbnailJobClient(),
        fetchImage: fetchThumbnailForUrl,
        processImage: processThumbnailImage,
      },
      {
        limit: options.jobLimit ?? 8,
        maxLimit: THUMBNAIL_CRON_BATCH_LIMIT,
        userId: null,
      },
    );
  } catch {
    thumbnails = { ...emptyThumbnailRunSummary(), errors: 1 };
  }

  let cleanup = emptyCleanupSummary();
  try {
    cleanup = await processThumbnailCleanup(
      createThumbnailCleanupClient(),
      options.cleanupLimit ?? 15,
    );
  } catch {
    cleanup = { ...emptyCleanupSummary(), errors: 1 };
  }

  return { backfilled, thumbnails, cleanup };
}
