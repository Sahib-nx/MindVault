import "server-only";

import { createHash } from "node:crypto";

import { createAdminClient } from "@/lib/supabase/admin";
import type { ClaimedCleanupJobRow, ThumbnailCleanupClient } from "@/lib/thumbnails/cleanup-core";
import {
  THUMBNAIL_BUCKET,
  THUMBNAIL_CONTENT_TYPE,
  buildPrivateThumbnailObjectPath,
  buildThumbnailDeliveryUrl,
  isCachedThumbnailUrl,
} from "@/lib/thumbnails/thumbnail-url";

export interface ClaimedThumbnailJobRow {
  job_id: string;
  user_id: string;
  resource_id: string;
  original_url: string;
  platform: string;
  resource_type: string;
  extracted_title: string;
  attempt: number;
  max_attempts: number;
  lock_token: string;
}

export interface ClaimThumbnailJobsInput {
  workerId: string;
  limit: number;
  userId: string | null;
}

export interface CompleteThumbnailJobInput {
  jobId: string;
  lockToken: string;
  status: "ready" | "skipped";
  thumbnailUrl?: string | null;
  source?: string | null;
  hash?: string | null;
  errorCode?: string | null;
}

export interface ThumbnailJobClient {
  claimJobs(input: ClaimThumbnailJobsInput): Promise<ClaimedThumbnailJobRow[]>;
  uploadThumbnail(
    userId: string,
    resourceId: string,
    hash: string,
    bytes: Uint8Array,
  ): Promise<string | null>;
  completeJob(input: CompleteThumbnailJobInput): Promise<string>;
  failJob(jobId: string, lockToken: string, errorCode: string, permanent: boolean): Promise<string>;
}

function asOutcome(data: unknown): string {
  return typeof data === "string" && data.length > 0 ? data : "ignored";
}

function isAlreadyExistsError(error: { statusCode?: string | number; message?: string }): boolean {
  const status = String(error.statusCode ?? "");
  return status === "409" || /already exists|duplicate/i.test(error.message ?? "");
}

function deriveUserScope(userId: string): string {
  return createHash("sha256").update(userId.toLowerCase(), "utf8").digest("hex").slice(0, 12);
}

/**
 * Narrow server-only client for private thumbnail Storage objects, durable job
 * RPCs, bounded backfill and reference-aware cleanup.
 *
 * Objects are always stored privately under `<user_id>/thumbnails/<sha256>.webp`.
 * Public Storage URLs are never returned to the browser.
 */
export function createThumbnailJobClient(): ThumbnailJobClient {
  const admin = createAdminClient();

  return {
    async claimJobs({ workerId, limit, userId }) {
      const { data, error } = await admin.rpc("claim_thumbnail_jobs", {
        p_worker_id: workerId,
        p_limit: limit,
        p_user_id: userId,
      });
      if (error) throw error;
      return Array.isArray(data) ? (data as unknown as ClaimedThumbnailJobRow[]) : [];
    },

    async uploadThumbnail(userId, resourceId, hash, bytes) {
      const objectPath = buildPrivateThumbnailObjectPath(userId, hash);
      if (!objectPath) return null;

      const bucket = admin.storage.from(THUMBNAIL_BUCKET);
      const { error } = await bucket.upload(objectPath, bytes, {
        contentType: THUMBNAIL_CONTENT_TYPE,
        cacheControl: "31536000",
        upsert: false,
      });
      if (
        error &&
        !isAlreadyExistsError(error as { statusCode?: string | number; message?: string })
      ) {
        throw error;
      }

      const deliveryUrl = buildThumbnailDeliveryUrl(resourceId, hash, deriveUserScope(userId));
      return deliveryUrl && isCachedThumbnailUrl(deliveryUrl) ? deliveryUrl : null;
    },

    async completeJob({ jobId, lockToken, status, thumbnailUrl, source, hash, errorCode }) {
      const { data, error } = await admin.rpc("complete_thumbnail_job", {
        p_job_id: jobId,
        p_lock_token: lockToken,
        p_thumbnail_url: thumbnailUrl ?? null,
        p_source: source ?? null,
        p_hash: hash ?? null,
        p_status: status,
        p_error_code: errorCode ?? null,
      });
      if (error) throw error;
      return asOutcome(data);
    },

    async failJob(jobId, lockToken, errorCode, permanent) {
      const { data, error } = await admin.rpc("fail_thumbnail_job", {
        p_job_id: jobId,
        p_lock_token: lockToken,
        p_error_code: errorCode,
        p_permanent: permanent,
      });
      if (error) throw error;
      return asOutcome(data);
    },
  };
}

/** Downloads one private thumbnail WebP AFTER caller authentication and RLS check. */
export async function downloadPrivateThumbnail(
  userId: string,
  hash: string,
): Promise<Uint8Array | null> {
  const objectPath = buildPrivateThumbnailObjectPath(userId, hash);
  if (!objectPath) return null;

  const admin = createAdminClient();
  const { data, error } = await admin.storage.from(THUMBNAIL_BUCKET).download(objectPath);
  if (error || !data) return null;
  const buffer = await data.arrayBuffer();
  return new Uint8Array(buffer);
}

/** Enqueues up to `limit` pre-migration resources with `thumbnail_status = 'not_requested'`. */
export async function enqueueMissingThumbnails(limit = 15): Promise<number> {
  const safeLimit = Math.min(100, Math.max(1, Math.floor(Number.isFinite(limit) ? limit : 15)));
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("enqueue_missing_thumbnails", {
    p_limit: safeLimit,
  });
  if (error) throw error;
  return typeof data === "number" && Number.isFinite(data) ? data : 0;
}

export function createThumbnailCleanupClient(): ThumbnailCleanupClient {
  const admin = createAdminClient();

  return {
    async claimCleanupJobs(limit) {
      const { data, error } = await admin.rpc("claim_thumbnail_cleanup_jobs", {
        p_limit: limit,
      });
      if (error) throw error;
      return Array.isArray(data) ? (data as unknown as ClaimedCleanupJobRow[]) : [];
    },

    async deleteObject(objectPath) {
      const { error } = await admin.storage.from(THUMBNAIL_BUCKET).remove([objectPath]);
      if (error) throw error;
    },

    async completeCleanupJob(jobId, lockToken) {
      const { data, error } = await admin.rpc("complete_thumbnail_cleanup_job", {
        p_job_id: jobId,
        p_lock_token: lockToken,
      });
      if (error) throw error;
      return asOutcome(data);
    },

    async failCleanupJob(jobId, lockToken, errorCode) {
      const { data, error } = await admin.rpc("fail_thumbnail_cleanup_job", {
        p_job_id: jobId,
        p_lock_token: lockToken,
        p_error_code: errorCode,
      });
      if (error) throw error;
      return asOutcome(data);
    },
  };
}
