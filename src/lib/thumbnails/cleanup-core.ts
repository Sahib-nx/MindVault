/**
 * Pure reference-aware cleanup worker orchestration.
 *
 * The database RPC `claim_thumbnail_cleanup_jobs` verifies zero remaining
 * resource references for that user before handing out any object path. This
 * module executes Storage removals and updates queue state without throwing.
 */

export interface ClaimedCleanupJobRow {
  job_id: string;
  user_id: string;
  hash: string;
  object_path: string;
  lock_token: string;
}

export interface ThumbnailCleanupClient {
  claimCleanupJobs(limit: number): Promise<ClaimedCleanupJobRow[]>;
  deleteObject(objectPath: string): Promise<void>;
  completeCleanupJob(jobId: string, lockToken: string): Promise<string>;
  failCleanupJob(jobId: string, lockToken: string, errorCode: string): Promise<string>;
}

export interface ThumbnailCleanupSummary {
  claimed: number;
  deleted: number;
  retrying: number;
  failed: number;
  errors: number;
}

export function emptyCleanupSummary(): ThumbnailCleanupSummary {
  return { claimed: 0, deleted: 0, retrying: 0, failed: 0, errors: 0 };
}

export async function processThumbnailCleanup(
  client: ThumbnailCleanupClient,
  limit = 15,
): Promise<ThumbnailCleanupSummary> {
  const summary = emptyCleanupSummary();
  const safeLimit = Math.min(50, Math.max(1, Math.floor(Number.isFinite(limit) ? limit : 15)));

  const jobs = await client.claimCleanupJobs(safeLimit);
  summary.claimed = jobs.length;

  for (const job of jobs) {
    try {
      await client.deleteObject(job.object_path);
    } catch {
      try {
        const outcome = await client.failCleanupJob(job.job_id, job.lock_token, "storage_error");
        if (outcome === "retrying") summary.retrying += 1;
        else if (outcome === "failed") summary.failed += 1;
      } catch {
        summary.errors += 1;
      }
      continue;
    }

    try {
      const outcome = await client.completeCleanupJob(job.job_id, job.lock_token);
      if (outcome === "completed") summary.deleted += 1;
    } catch {
      summary.errors += 1;
    }
  }

  return summary;
}
