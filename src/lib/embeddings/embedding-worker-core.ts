import { AIError } from "@/lib/ai/errors";
import type { AIProviderId } from "@/lib/ai/types";
import type {
  ClaimedEmbeddingJobRow,
  EmbeddingJobClient,
} from "@/lib/embeddings/embedding-job-client";
import { getEmbeddingConfigForProvider } from "@/lib/embeddings/registry";
import type { EmbeddingProviderAdapter } from "@/lib/embeddings/provider-interface";
import { formatEmbeddingVector } from "@/lib/embeddings/vector";

export const EMBEDDING_WORKER_ID = "mindvault-embedding-worker";
export const EMBEDDING_WORKER_BATCH_LIMIT = 5;

export interface EmbeddingWorkerDeps {
  jobs: EmbeddingJobClient;
  /** Loads the encrypted API key of the job's own provider for a verified user. */
  loadCredential(userId: string, provider: AIProviderId): Promise<string>;
  /** Returns the verified adapter for a job's provider; throws when unsupported. */
  getAdapter(provider: string): EmbeddingProviderAdapter;
  workerId?: string;
}

export interface ProcessEmbeddingJobsOptions {
  limit?: number;
  /** When set, only this verified user's jobs are claimed. */
  userId?: string | null;
  /**
   * The user's active provider. When set, only jobs of that provider are
   * claimed, so an old provider's pending work stays queued and costs nothing.
   * For a user-scoped run a null provider means "no active provider": no jobs
   * are claimed at all.
   */
  provider?: AIProviderId | null;
}

export interface EmbeddingJobRunSummary {
  claimed: number;
  completed: number;
  requeued: number;
  retrying: number;
  failed: number;
  ignored: number;
  errors: number;
}

export function emptyEmbeddingRunSummary(): EmbeddingJobRunSummary {
  return { claimed: 0, completed: 0, requeued: 0, retrying: 0, failed: 0, ignored: 0, errors: 0 };
}

function recordOutcome(summary: EmbeddingJobRunSummary, outcome: string): void {
  switch (outcome) {
    case "completed":
      summary.completed += 1;
      break;
    case "requeued":
      summary.requeued += 1;
      break;
    case "retrying":
      summary.retrying += 1;
      break;
    case "failed":
      summary.failed += 1;
      break;
    default:
      summary.ignored += 1;
      break;
  }
}

function errorCodeFor(error: unknown): string {
  if (error instanceof AIError) return error.code;
  return "unknown_error";
}

function isSupportedJob(adapter: EmbeddingProviderAdapter, job: ClaimedEmbeddingJobRow): boolean {
  let config;
  try {
    config = getEmbeddingConfigForProvider(job.provider as AIProviderId);
  } catch {
    return false;
  }
  return (
    job.provider === adapter.providerId &&
    job.model === adapter.modelId &&
    Number(job.embedding_version) === config.embeddingVersion &&
    Number(job.dimensions) === adapter.dimensions &&
    adapter.dimensions === config.dimensions
  );
}

async function safeFail(
  jobs: EmbeddingJobClient,
  job: ClaimedEmbeddingJobRow,
  code: string,
  summary: EmbeddingJobRunSummary,
): Promise<void> {
  try {
    const outcome = await jobs.failJob(job.job_id, job.lock_token, code);
    recordOutcome(summary, outcome);
  } catch {
    // The job lock expires and is recovered by the next claim if this call
    // cannot reach Postgres. Never throw out of a single-job failure.
    summary.errors += 1;
  }
}

/**
 * Processes a bounded batch of durable embedding jobs.
 *
 * - Jobs are claimed atomically in Postgres with FOR UPDATE SKIP LOCKED.
 * - Each job is embedded with the adapter and credential of the provider on
 *   the job row, so Gemini jobs never call NVIDIA and vice versa.
 * - Only stored resource metadata text from the job is sent to the provider.
 * - Completed vectors are stored only if the job still owns its lock and the
 *   resource content hash has not changed while the provider call ran.
 * - Provider/credential failures are recorded as safe codes; one job failing
 *   never aborts the batch.
 */
export async function processEmbeddingJobs(
  deps: EmbeddingWorkerDeps,
  options: ProcessEmbeddingJobsOptions = {},
): Promise<EmbeddingJobRunSummary> {
  const summary = emptyEmbeddingRunSummary();
  const rawLimit = options.limit ?? EMBEDDING_WORKER_BATCH_LIMIT;
  const limit = Math.min(10, Math.max(1, Math.floor(Number.isFinite(rawLimit) ? rawLimit : 5)));
  const workerId = deps.workerId ?? EMBEDDING_WORKER_ID;
  const userId = options.userId ?? null;
  const activeProvider = options.provider ?? null;

  // A user-scoped run without an active provider claims nothing. NULL is never
  // treated as permission to claim jobs from every provider. The claim RPC
  // enforces the same rule; this guard keeps the two layers in agreement and
  // avoids a needless database call.
  if (userId && !activeProvider) {
    return summary;
  }

  const jobs = await deps.jobs.claimJobs({ workerId, limit, userId, provider: activeProvider });
  summary.claimed = jobs.length;

  for (const job of jobs) {
    // Defensive: the claim RPC already filters by provider. A job from another
    // provider is never sent to this provider's endpoint or key.
    if (activeProvider && job.provider !== activeProvider) {
      summary.ignored += 1;
      continue;
    }

    let adapter: EmbeddingProviderAdapter;
    try {
      adapter = deps.getAdapter(job.provider);
    } catch {
      await safeFail(deps.jobs, job, "unsupported_model", summary);
      continue;
    }

    if (!isSupportedJob(adapter, job)) {
      await safeFail(deps.jobs, job, "unsupported_model", summary);
      continue;
    }

    const content = typeof job.content_text === "string" ? job.content_text.trim() : "";
    if (!content) {
      await safeFail(deps.jobs, job, "invalid_request", summary);
      continue;
    }

    let apiKey: string;
    try {
      apiKey = await deps.loadCredential(job.user_id, adapter.providerId);
    } catch (error) {
      const code = error instanceof AIError ? error.code : "credential_decryption_failed";
      await safeFail(deps.jobs, job, code, summary);
      continue;
    }

    let vectorText: string;
    try {
      const result = await adapter.embedDocument({ apiKey, text: content });
      if (
        result.providerId !== adapter.providerId ||
        result.modelId !== adapter.modelId ||
        result.dimensions !== adapter.dimensions
      ) {
        throw new AIError("malformed_response", { providerId: adapter.providerId });
      }
      try {
        vectorText = formatEmbeddingVector(result.values, Number(job.dimensions));
      } catch {
        throw new AIError("malformed_response", { providerId: adapter.providerId });
      }
    } catch (error) {
      await safeFail(deps.jobs, job, errorCodeFor(error), summary);
      continue;
    }

    try {
      const outcome = await deps.jobs.completeJob(job.job_id, job.lock_token, vectorText);
      recordOutcome(summary, outcome);
    } catch {
      // Complete failed transiently; the stale-lock recovery will retry the
      // job (or mark it failed after max attempts).
      summary.errors += 1;
    }
  }

  return summary;
}
