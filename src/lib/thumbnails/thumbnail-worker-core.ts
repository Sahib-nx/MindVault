import type { ThumbnailFetchOutcome } from "@/lib/thumbnails/fetch-core";
import type { ProcessedThumbnailResult } from "@/lib/thumbnails/processor-core";
import type {
  ClaimedThumbnailJobRow,
  ThumbnailJobClient,
} from "@/lib/thumbnails/thumbnail-job-client";
import { isPermanentThumbnailError } from "@/lib/thumbnails/thumbnail-url";

export const THUMBNAIL_WORKER_ID = "mindvault-thumbnail-worker";
export const THUMBNAIL_WORKER_BATCH_LIMIT = 3;
export const THUMBNAIL_CRON_BATCH_LIMIT = 10;

export interface ThumbnailWorkerDeps {
  jobs: ThumbnailJobClient;
  fetchImage: (url: string) => Promise<ThumbnailFetchOutcome>;
  processImage: (bytes: Uint8Array) => Promise<ProcessedThumbnailResult>;
  workerId?: string;
}

export interface ProcessThumbnailJobsOptions {
  limit?: number;
  maxLimit?: number;
  userId?: string | null;
}

export interface ThumbnailJobRunSummary {
  claimed: number;
  completed: number;
  skipped: number;
  retrying: number;
  failed: number;
  ignored: number;
  errors: number;
  processorUnavailable: boolean;
}

export function emptyThumbnailRunSummary(): ThumbnailJobRunSummary {
  return {
    claimed: 0,
    completed: 0,
    skipped: 0,
    retrying: 0,
    failed: 0,
    ignored: 0,
    errors: 0,
    processorUnavailable: false,
  };
}

function recordFailOutcome(summary: ThumbnailJobRunSummary, outcome: string): void {
  if (outcome === "retrying") summary.retrying += 1;
  else if (outcome === "failed") summary.failed += 1;
  else summary.ignored += 1;
}

async function safeFail(
  jobs: ThumbnailJobClient,
  job: ClaimedThumbnailJobRow,
  errorCode: string,
  permanent: boolean,
  summary: ThumbnailJobRunSummary,
): Promise<void> {
  try {
    const outcome = await jobs.failJob(job.job_id, job.lock_token, errorCode, permanent);
    recordFailOutcome(summary, outcome);
  } catch {
    summary.errors += 1;
  }
}

async function safeSkip(
  jobs: ThumbnailJobClient,
  job: ClaimedThumbnailJobRow,
  errorCode: string,
  summary: ThumbnailJobRunSummary,
): Promise<void> {
  try {
    const outcome = await jobs.completeJob({
      jobId: job.job_id,
      lockToken: job.lock_token,
      status: "skipped",
      errorCode,
    });
    if (outcome === "completed") summary.skipped += 1;
    else summary.ignored += 1;
  } catch {
    summary.errors += 1;
  }
}

/**
 * Processes a bounded batch of low-priority thumbnail jobs.
 *
 * - Completely independent of AI providers and credentials.
 * - Permanent errors stop retrying immediately so jobs never loop forever.
 * - When `processor_unavailable` occurs, the job fails immediately without
 *   burning retries, `processorUnavailable` is flagged for alerting, and the
 *   remaining batch stops right away to avoid churning queued jobs.
 */
export async function processThumbnailJobs(
  deps: ThumbnailWorkerDeps,
  options: ProcessThumbnailJobsOptions = {},
): Promise<ThumbnailJobRunSummary> {
  const summary = emptyThumbnailRunSummary();
  const maxAllowed = Math.min(20, Math.max(1, Math.floor(options.maxLimit ?? 5)));
  const rawLimit = options.limit ?? THUMBNAIL_WORKER_BATCH_LIMIT;
  const limit = Math.min(
    maxAllowed,
    Math.max(1, Math.floor(Number.isFinite(rawLimit) ? rawLimit : 3)),
  );
  const workerId = deps.workerId ?? THUMBNAIL_WORKER_ID;
  const userId = options.userId ?? null;

  const jobs = await deps.jobs.claimJobs({ workerId, limit, userId });
  summary.claimed = jobs.length;

  for (const job of jobs) {
    let fetchOutcome: ThumbnailFetchOutcome;
    try {
      fetchOutcome = await deps.fetchImage(job.original_url);
    } catch {
      await safeFail(deps.jobs, job, "network_error", false, summary);
      continue;
    }

    if (fetchOutcome.status === "skipped") {
      await safeSkip(deps.jobs, job, fetchOutcome.errorCode, summary);
      continue;
    }

    if (fetchOutcome.status === "failed") {
      const permanent =
        !fetchOutcome.retryable || isPermanentThumbnailError(fetchOutcome.errorCode);
      if (permanent && fetchOutcome.errorCode === "http_not_found") {
        await safeSkip(deps.jobs, job, fetchOutcome.errorCode, summary);
      } else {
        await safeFail(deps.jobs, job, fetchOutcome.errorCode, permanent, summary);
      }
      continue;
    }

    let processed: ProcessedThumbnailResult;
    try {
      processed = await deps.processImage(fetchOutcome.bytes);
    } catch {
      await safeFail(deps.jobs, job, "invalid_image", true, summary);
      continue;
    }

    if (!processed.ok) {
      if (processed.errorCode === "processor_unavailable") {
        summary.processorUnavailable = true;
        await safeFail(deps.jobs, job, "processor_unavailable", true, summary);
        break;
      }
      const permanent = isPermanentThumbnailError(processed.errorCode);
      await safeFail(deps.jobs, job, processed.errorCode, permanent, summary);
      continue;
    }

    let deliveryUrl: string | null;
    try {
      deliveryUrl = await deps.jobs.uploadThumbnail(
        job.user_id,
        job.resource_id,
        processed.hash,
        processed.bytes,
      );
    } catch {
      await safeFail(deps.jobs, job, "storage_error", false, summary);
      continue;
    }

    if (!deliveryUrl) {
      await safeFail(deps.jobs, job, "storage_invalid_url", true, summary);
      continue;
    }

    try {
      const outcome = await deps.jobs.completeJob({
        jobId: job.job_id,
        lockToken: job.lock_token,
        status: "ready",
        thumbnailUrl: deliveryUrl,
        source: fetchOutcome.source,
        hash: processed.hash,
      });
      if (outcome === "completed") summary.completed += 1;
      else summary.ignored += 1;
    } catch {
      summary.errors += 1;
    }
  }

  return summary;
}
