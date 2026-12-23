import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";

export interface ClaimedEnrichmentJobRow {
  job_id: string;
  user_id: string;
  resource_id: string;
  provider: string;
  model: string;
  content_hash: string;
  attempt: number;
  max_attempts: number;
  lock_token: string;
  original_url: string;
  platform: string;
  resource_type: string;
  title: string;
  description: string;
  extraction_status: string;
  extracted_title: string;
  extracted_description: string;
  extracted_site_name: string;
  extracted_text: string;
  tags: string[];
  collections: { id: string; name: string }[];
  title_locked: boolean;
  description_locked: boolean;
  type_locked: boolean;
  tags_locked: boolean;
  collections_locked: boolean;
}

export interface ClaimEnrichmentJobsInput {
  workerId: string;
  limit: number;
  userId: string | null;
  provider?: string | null;
}

export interface RecordEnrichmentExtractionInput {
  status: "ready" | "skipped" | "failed";
  errorCode: string | null;
  title: string | null;
  description: string | null;
  siteName: string | null;
  text: string | null;
}

export interface EnrichmentJobClient {
  claimJobs(input: ClaimEnrichmentJobsInput): Promise<ClaimedEnrichmentJobRow[]>;
  recordExtraction(
    jobId: string,
    lockToken: string,
    extraction: RecordEnrichmentExtractionInput,
  ): Promise<string>;
  completeJob(jobId: string, lockToken: string, result: Record<string, unknown>): Promise<string>;
  failJob(jobId: string, lockToken: string, errorCode: string): Promise<string>;
}

function asOutcome(data: unknown): string {
  return typeof data === "string" && data.length > 0 ? data : "ignored";
}

/**
 * Narrow server-only client for the Phase 9 enrichment worker RPCs.
 *
 * `embedding_jobs` has no API-role grants, so the isolated admin client is used
 * only for these service-role RPCs. Each job carries the user id stored in
 * Postgres; results are validated by the worker and again by the database.
 */
export function createEnrichmentJobClient(): EnrichmentJobClient {
  const admin = createAdminClient();

  return {
    async claimJobs({ workerId, limit, userId, provider }) {
      const { data, error } = await admin.rpc("claim_enrichment_jobs", {
        p_worker_id: workerId,
        p_limit: limit,
        p_user_id: userId,
        p_provider: provider ?? null,
      });
      if (error) throw error;
      return Array.isArray(data) ? (data as unknown as ClaimedEnrichmentJobRow[]) : [];
    },
    async recordExtraction(jobId, lockToken, extraction) {
      const { data, error } = await admin.rpc("record_enrichment_extraction", {
        p_job_id: jobId,
        p_lock_token: lockToken,
        p_status: extraction.status,
        p_error_code: extraction.errorCode,
        p_title: extraction.title,
        p_description: extraction.description,
        p_site_name: extraction.siteName,
        p_text: extraction.text,
      });
      if (error) throw error;
      return asOutcome(data);
    },
    async completeJob(jobId, lockToken, result) {
      const { data, error } = await admin.rpc("complete_enrichment_job", {
        p_job_id: jobId,
        p_lock_token: lockToken,
        p_result: result,
      });
      if (error) throw error;
      return asOutcome(data);
    },
    async failJob(jobId, lockToken, errorCode) {
      const { data, error } = await admin.rpc("fail_enrichment_job", {
        p_job_id: jobId,
        p_lock_token: lockToken,
        p_error_code: errorCode,
      });
      if (error) throw error;
      return asOutcome(data);
    },
  };
}
