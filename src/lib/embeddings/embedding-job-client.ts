import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";

export interface ClaimedEmbeddingJobRow {
  job_id: string;
  user_id: string;
  resource_id: string;
  provider: string;
  model: string;
  embedding_version: number;
  dimensions: number;
  content_hash: string;
  content_text: string;
  attempt: number;
  max_attempts: number;
  lock_token: string;
}

export interface ClaimEmbeddingJobsInput {
  workerId: string;
  limit: number;
  /** Null claims across users (operator worker); a uuid scopes to one user. */
  userId: string | null;
  /**
   * The user's active provider. When set, only that provider's jobs are
   * claimed, so an old provider's queue is never processed or paid for. For a
   * user-scoped claim (userId set) a null provider claims nothing.
   */
  provider?: string | null;
}

/**
 * Narrow server-only client for the Phase 5 embedding worker RPCs.
 *
 * The admin (secret key) client is required only because `embedding_jobs` and
 * `resource_embeddings` have no API-role grants. These RPCs are the only
 * admin operations exposed here: claim queued jobs, complete a locked job with
 * a validated vector, or record a safe failure code. They never return
 * credentials or vectors to a browser, and every job carries the user id
 * stored in Postgres (not a browser-supplied id).
 */
export interface EmbeddingJobClient {
  claimJobs(input: ClaimEmbeddingJobsInput): Promise<ClaimedEmbeddingJobRow[]>;
  completeJob(jobId: string, lockToken: string, embedding: string): Promise<string>;
  failJob(jobId: string, lockToken: string, errorCode: string): Promise<string>;
}

function asOutcome(data: unknown): string {
  return typeof data === "string" && data.length > 0 ? data : "ignored";
}

export function createEmbeddingJobClient(): EmbeddingJobClient {
  const admin = createAdminClient();

  return {
    async claimJobs({ workerId, limit, userId, provider }) {
      const { data, error } = await admin.rpc("claim_embedding_jobs", {
        p_worker_id: workerId,
        p_limit: limit,
        p_user_id: userId,
        p_provider: provider ?? null,
      });
      if (error) throw error;
      return Array.isArray(data) ? (data as unknown as ClaimedEmbeddingJobRow[]) : [];
    },
    async completeJob(jobId, lockToken, embedding) {
      const { data, error } = await admin.rpc("complete_embedding_job", {
        p_job_id: jobId,
        p_lock_token: lockToken,
        p_embedding: embedding,
      });
      if (error) throw error;
      return asOutcome(data);
    },
    async failJob(jobId, lockToken, errorCode) {
      const { data, error } = await admin.rpc("fail_embedding_job", {
        p_job_id: jobId,
        p_lock_token: lockToken,
        p_error_code: errorCode,
      });
      if (error) throw error;
      return asOutcome(data);
    },
  };
}
