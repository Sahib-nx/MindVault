import { AIError } from "@/lib/ai/errors";
import type { AIProviderId } from "@/lib/ai/types";
import { extractUrlContent, type ExtractionOutcome } from "@/lib/capture/extract-core";
import type { YouTubeOEmbedMetadata } from "@/lib/capture/youtube-oembed-core";
import type {
  ClaimedEnrichmentJobRow,
  EnrichmentJobClient,
} from "@/lib/enrichment/enrichment-job-client";
import {
  buildEnrichmentPrompt,
  ENRICHMENT_SYSTEM_INSTRUCTION,
  extractionForPrompt,
  type EnrichmentPromptInput,
} from "@/lib/enrichment/prompt";
import {
  ENRICHMENT_MAX_OUTPUT_TOKENS,
  ENRICHMENT_WORKER_BATCH_LIMIT,
  ENRICHMENT_WORKER_ID,
  getEnrichmentAnswerModel,
  isEnrichmentAnswerModel,
} from "@/lib/enrichment/registry";
import { parseEnrichmentOutput, type EnrichmentRpcResult } from "@/lib/enrichment/schema";

export interface EnrichmentWorkerDeps {
  jobs: EnrichmentJobClient;
  /** Safe extraction for one URL. Never executes page scripts. */
  extract?: (url: string) => Promise<ExtractionOutcome>;
  /** Safe public YouTube oEmbed metadata lookup (no scraping, no media). */
  fetchYouTubeMetadata?: (url: string) => Promise<YouTubeOEmbedMetadata | null>;
  /** Calls the active provider's verified answer model. */
  generate(input: {
    userId: string;
    provider: AIProviderId;
    modelId: string;
    systemInstruction: string;
    prompt: string;
    maxOutputTokens: number;
  }): Promise<{ text: string }>;
  workerId?: string;
}

export interface ProcessEnrichmentJobsOptions {
  limit?: number;
  userId?: string | null;
  provider?: AIProviderId | null;
}

export interface EnrichmentJobRunSummary {
  claimed: number;
  completed: number;
  requeued: number;
  retrying: number;
  failed: number;
  ignored: number;
  errors: number;
}

export function emptyEnrichmentRunSummary(): EnrichmentJobRunSummary {
  return { claimed: 0, completed: 0, requeued: 0, retrying: 0, failed: 0, ignored: 0, errors: 0 };
}

function recordOutcome(summary: EnrichmentJobRunSummary, outcome: string): void {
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

async function safeFail(
  jobs: EnrichmentJobClient,
  job: ClaimedEnrichmentJobRow,
  code: string,
  summary: EnrichmentJobRunSummary,
): Promise<void> {
  try {
    const outcome = await jobs.failJob(job.job_id, job.lock_token, code);
    recordOutcome(summary, outcome);
  } catch {
    summary.errors += 1;
  }
}

function hasStoredExtraction(job: ClaimedEnrichmentJobRow): boolean {
  return job.extraction_status === "ready" || job.extraction_status === "skipped";
}

function promptExtractionFromJob(
  job: ClaimedEnrichmentJobRow,
): EnrichmentPromptInput["extraction"] {
  return {
    status: job.extraction_status || "not_requested",
    title: job.extracted_title || null,
    description: job.extracted_description || null,
    siteName: job.extracted_site_name || null,
    text: job.extracted_text || null,
  };
}

const GENERIC_PLATFORM_TITLES = new Set([
  "instagram reel",
  "instagram post",
  "instagram video",
  "instagram link",
  "instagram.com",
  "youtube.com",
  "youtu.be",
]);

function hasMinimalTopicEvidence(
  job: ClaimedEnrichmentJobRow,
  extraction: EnrichmentPromptInput["extraction"],
): boolean {
  if ((job.description ?? "").trim().length >= 8) return true;
  if ((extraction.title ?? "").trim().length >= 3) return true;
  if ((extraction.description ?? "").trim().length >= 8) return true;
  if ((extraction.text ?? "").trim().length >= 16) return true;

  const title = (job.title ?? "").trim().toLowerCase();
  if (!title || GENERIC_PLATFORM_TITLES.has(title)) return false;
  // Bare shortcode fallbacks like "dhp4lpsq0 · instagram.com" carry no topic signal.
  if (/^[a-z0-9_-]{6,20}\s*·\s*instagram\.com$/i.test(title)) return false;
  if (job.platform === "instagram" && !/\s/.test(title) && /^[a-z0-9_-]{6,20}$/i.test(title)) {
    return false;
  }
  return true;
}

function sanitizeResultForJob(
  job: ClaimedEnrichmentJobRow,
  result: EnrichmentRpcResult,
): EnrichmentRpcResult {
  const collectionIds = new Set((job.collections ?? []).map((item) => item.id));
  let collectionId =
    result.collection_id && collectionIds.has(result.collection_id) ? result.collection_id : null;
  let newCollectionName = collectionId ? null : result.new_collection_name;

  if (job.collections_locked) {
    collectionId = null;
    newCollectionName = null;
  }

  return {
    summary: result.summary,
    title: job.title_locked ? null : result.title,
    description: job.description_locked ? null : result.description,
    type: job.type_locked ? null : result.type,
    tags: job.tags_locked ? [] : result.tags,
    collection_id: collectionId,
    new_collection_name: newCollectionName,
  };
}

/**
 * Processes a bounded batch of durable enrichment jobs.
 *
 * - Jobs are claimed atomically with stale-lock recovery and provider checks.
 * - Safe extraction runs once per resource (or reuses a stored ready/skipped
 *   result) and never blocks saving.
 * - AI output is parsed with a strict Zod schema before the database applies
 *   it. Manual locks are enforced in both the worker and the database.
 * - A failure on one job never aborts the batch; retries are scheduled by the
 *   database RPC with bounded backoff.
 */
export async function processEnrichmentJobs(
  deps: EnrichmentWorkerDeps,
  options: ProcessEnrichmentJobsOptions = {},
): Promise<EnrichmentJobRunSummary> {
  const summary = emptyEnrichmentRunSummary();
  const rawLimit = options.limit ?? ENRICHMENT_WORKER_BATCH_LIMIT;
  const limit = Math.min(10, Math.max(1, Math.floor(Number.isFinite(rawLimit) ? rawLimit : 3)));
  const workerId = deps.workerId ?? ENRICHMENT_WORKER_ID;
  const userId = options.userId ?? null;
  const activeProvider = options.provider ?? null;

  if (userId && !activeProvider) return summary;

  const jobs = await deps.jobs.claimJobs({ workerId, limit, userId, provider: activeProvider });
  summary.claimed = jobs.length;
  const extract = deps.extract ?? ((url: string) => extractUrlContent(url));

  for (const job of jobs) {
    if (activeProvider && job.provider !== activeProvider) {
      summary.ignored += 1;
      continue;
    }

    if (
      (job.provider !== "google_gemini" && job.provider !== "nvidia_nemotron") ||
      !isEnrichmentAnswerModel(job.provider, job.model) ||
      job.model !== getEnrichmentAnswerModel(job.provider)
    ) {
      await safeFail(deps.jobs, job, "unsupported_model", summary);
      continue;
    }

    let promptExtraction = promptExtractionFromJob(job);

    if (!hasStoredExtraction(job)) {
      let outcome: ExtractionOutcome;
      if (job.platform === "youtube" && deps.fetchYouTubeMetadata) {
        let oembed: YouTubeOEmbedMetadata | null = null;
        try {
          oembed = await deps.fetchYouTubeMetadata(job.original_url);
        } catch {
          oembed = null;
        }
        outcome = oembed
          ? {
              status: "ready",
              title: oembed.title,
              description: null,
              siteName: oembed.authorName ? `${oembed.authorName} · YouTube` : "YouTube",
              text: [
                `Video title: ${oembed.title}`,
                oembed.authorName ? `Channel: ${oembed.authorName}` : null,
                "Source: YouTube oEmbed metadata only (video transcript/content was not accessed).",
              ]
                .filter(Boolean)
                .join("\n"),
              finalUrl: job.original_url,
            }
          : { status: "skipped", errorCode: "platform_limited" };
      } else {
        try {
          outcome = await extract(job.original_url);
        } catch {
          outcome = { status: "failed", errorCode: "extraction_failed" };
        }
      }

      let recordResult: string;
      try {
        recordResult = await deps.jobs.recordExtraction(job.job_id, job.lock_token, {
          status: outcome.status,
          errorCode: outcome.status === "ready" ? null : outcome.errorCode,
          title: outcome.status === "ready" ? outcome.title : null,
          description: outcome.status === "ready" ? outcome.description : null,
          siteName: outcome.status === "ready" ? outcome.siteName : null,
          text: outcome.status === "ready" ? outcome.text : null,
        });
      } catch {
        summary.errors += 1;
        continue;
      }
      if (recordResult !== "recorded") {
        recordOutcome(summary, recordResult);
        continue;
      }
      promptExtraction = extractionForPrompt(outcome, promptExtraction);
    }

    // Honest sparse-content guard: when no real caption, title or extracted
    // metadata exists (e.g. URL-only Instagram Reel), skip the AI call instead
    // of hallucinating descriptions, topical tags or meaningless collections.
    if (!hasMinimalTopicEvidence(job, promptExtraction)) {
      try {
        const outcome = await deps.jobs.completeJob(job.job_id, job.lock_token, {
          summary:
            "Content could not be accessed automatically. Add a caption, title or note to organize this resource.",
          title: null,
          description: null,
          type: null,
          tags: [],
          collection_id: null,
          new_collection_name: null,
          insufficient_metadata: true,
        });
        recordOutcome(summary, outcome);
      } catch {
        summary.errors += 1;
      }
      continue;
    }

    const prompt = buildEnrichmentPrompt({
      url: job.original_url,
      platform: job.platform,
      resourceType: job.resource_type,
      title: job.title,
      description: job.description,
      extraction: promptExtraction,
      existingTags: Array.isArray(job.tags) ? job.tags : [],
      existingCollections: Array.isArray(job.collections) ? job.collections : [],
      locks: {
        title: Boolean(job.title_locked),
        description: Boolean(job.description_locked),
        type: Boolean(job.type_locked),
        tags: Boolean(job.tags_locked),
        collections: Boolean(job.collections_locked),
      },
    });

    let rawText: string;
    try {
      const generated = await deps.generate({
        userId: job.user_id,
        provider: job.provider as AIProviderId,
        modelId: job.model,
        systemInstruction: ENRICHMENT_SYSTEM_INSTRUCTION,
        prompt,
        maxOutputTokens: ENRICHMENT_MAX_OUTPUT_TOKENS,
      });
      rawText = generated.text;
    } catch (error) {
      await safeFail(deps.jobs, job, errorCodeFor(error), summary);
      continue;
    }

    const parsed = parseEnrichmentOutput(rawText);
    if (!parsed.ok) {
      await safeFail(deps.jobs, job, parsed.errorCode, summary);
      continue;
    }

    const result = sanitizeResultForJob(job, parsed.result);
    try {
      const outcome = await deps.jobs.completeJob(job.job_id, job.lock_token, {
        ...result,
      });
      recordOutcome(summary, outcome);
    } catch {
      summary.errors += 1;
    }
  }

  return summary;
}
