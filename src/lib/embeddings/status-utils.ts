import type { EmbeddingStatusSummary } from "@/lib/embeddings/types";

interface EmbeddingStatusRow {
  total_count?: unknown;
  ready_count?: unknown;
  pending_count?: unknown;
  failed_count?: unknown;
  queued_jobs?: unknown;
  running_jobs?: unknown;
  failed_jobs?: unknown;
  last_failure_code?: unknown;
}

export function emptyEmbeddingStatus(storageReady: boolean): EmbeddingStatusSummary {
  return {
    storageReady,
    totalCount: 0,
    readyCount: 0,
    pendingCount: 0,
    failedCount: 0,
    queuedJobs: 0,
    runningJobs: 0,
    failedJobs: 0,
    lastFailureCode: null,
  };
}

/**
 * Detects a missing Phase 5 function/table/column so older databases can keep
 * using keyword search while showing a clear setup notice.
 */
export function isMissingEmbeddingStorageError(
  error: { code?: string | null; message?: string | null } | null | undefined,
): boolean {
  if (!error) return false;
  const code = error.code ?? "";
  if (
    code === "42P01" ||
    code === "42703" ||
    code === "42883" ||
    code === "PGRST202" ||
    code === "PGRST204" ||
    code === "PGRST205"
  ) {
    return true;
  }
  const message = (error.message ?? "").toLowerCase();
  return (
    message.includes("could not find the function") ||
    message.includes("schema cache") ||
    message.includes("does not exist")
  );
}

function toCount(value: unknown): number {
  const parsed = typeof value === "number" ? value : Number(value ?? 0);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : 0;
}

/**
 * Maps the aggregate row returned by `get_my_embedding_status` into a safe
 * status summary. Unknown/malformed values fall back to zero and raw data is
 * never passed through to the browser.
 */
export function parseEmbeddingStatusRows(
  data: unknown,
  storageReady = true,
): EmbeddingStatusSummary {
  const rows = (Array.isArray(data) ? data : data ? [data] : []) as EmbeddingStatusRow[];
  const row = rows[0];
  if (!row) return emptyEmbeddingStatus(storageReady);

  const lastFailureCode =
    typeof row.last_failure_code === "string" &&
    row.last_failure_code.length > 0 &&
    row.last_failure_code.length <= 64
      ? row.last_failure_code
      : null;

  return {
    storageReady,
    totalCount: toCount(row.total_count),
    readyCount: toCount(row.ready_count),
    pendingCount: toCount(row.pending_count),
    failedCount: toCount(row.failed_count),
    queuedJobs: toCount(row.queued_jobs),
    runningJobs: toCount(row.running_jobs),
    failedJobs: toCount(row.failed_jobs),
    lastFailureCode,
  };
}
