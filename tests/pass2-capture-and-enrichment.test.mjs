// MindVault Pass 2 — Capture, AI Organization & Scheduled Worker Tests
// ---------------------------------------------------------------------------
// Runs with `npm test` without network, database or AI credentials.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { parseSharePayload } from "../src/lib/capture/share-payload.ts";
import {
  buildYouTubeOEmbedEndpoint,
  fetchYouTubeOEmbedWithDeps,
  parseYouTubeOEmbedPayload,
} from "../src/lib/capture/youtube-oembed-core.ts";
import { processEnrichmentJobs } from "../src/lib/enrichment/enrichment-worker-core.ts";
import { isSessionFreePath } from "../src/lib/supabase/public-routes.ts";
import { fallbackTitleFromUrl } from "../src/lib/url.ts";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const read = (...parts) => readFileSync(join(root, ...parts), "utf8");

function makeEnrichmentJob(overrides = {}) {
  return {
    job_id: "ej-1",
    user_id: "11111111-1111-4111-8111-111111111111",
    resource_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    provider: "google_gemini",
    model: "gemini-3.5-flash-lite",
    content_hash: "h".repeat(64),
    attempt: 1,
    max_attempts: 3,
    lock_token: "lock-1",
    original_url: "https://example.com/article",
    platform: "website",
    resource_type: "article",
    title: "Example Article",
    description: "",
    extraction_status: "not_requested",
    extracted_title: "",
    extracted_description: "",
    extracted_site_name: "",
    extracted_text: "",
    tags: ["typescript", "nextjs"],
    collections: [{ id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc", name: "Web Dev" }],
    title_locked: false,
    description_locked: false,
    type_locked: false,
    tags_locked: false,
    collections_locked: false,
    ...overrides,
  };
}

/* ------------------------------------------- SQL discovery & migration checks */

test("Pass 2 migration fixes claim_enrichment_jobs to return owner-scoped library tags and collections", () => {
  const sql = read("supabase", "migrations", "20261223150000_pass2_enrichment_discovery.sql");

  // Queries owner's existing tags/collections, NOT resource_tags/resource_collections.
  assert.match(sql, /from public\.tags t\s+where t\.user_id = c\.user_id/i);
  assert.match(sql, /from public\.collections col\s+where col\.user_id = c\.user_id/i);
  assert.doesNotMatch(sql, /from public\.resource_tags rt/i);
  assert.doesNotMatch(sql, /from public\.resource_collections rc/i);

  // Bounded deterministic limits & credential check for cross-user cron claims.
  assert.match(sql, /limit 100/);
  assert.match(sql, /limit 50/);
  assert.match(sql, /private\.user_has_ai_credential\(j\.user_id, j\.provider\)/);
  assert.match(sql, /for update skip locked/i);
  assert.match(sql, /insufficient_metadata/);

  // Least-privilege grants preserved.
  assert.match(sql, /revoke all on function public\.claim_enrichment_jobs/);
  assert.match(sql, /grant execute on function public\.claim_enrichment_jobs/);
  assert.match(sql, /grant execute on function public\.claim_embedding_jobs/);
  assert.match(sql, /grant execute on function public\.complete_enrichment_job/);
});

/* --------------------------------------------------------- YouTube oEmbed */

test("YouTube oEmbed builds strictly fixed canonical endpoints and parses metadata safely", async () => {
  const target = buildYouTubeOEmbedEndpoint("https://youtu.be/dQw4w9WgXcQ?t=42");
  assert.deepEqual(target, {
    videoId: "dQw4w9WgXcQ",
    endpointUrl:
      "https://www.youtube.com/oembed?format=json&url=https%3A%2F%2Fwww.youtube.com%2Fwatch%3Fv%3DdQw4w9WgXcQ",
  });
  assert.equal(buildYouTubeOEmbedEndpoint("https://evil.com/watch?v=dQw4w9WgXcQ"), null);

  const ok = await fetchYouTubeOEmbedWithDeps(
    "https://www.youtube.com/shorts/dQw4w9WgXcQ",
    async () => ({
      status: 200,
      contentType: "application/json; charset=utf-8",
      body: JSON.stringify({
        title: "Build faster React apps",
        author_name: "Dev Channel",
        provider_name: "YouTube",
        thumbnail_url: "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg",
      }),
    }),
  );
  assert.deepEqual(ok, {
    videoId: "dQw4w9WgXcQ",
    title: "Build faster React apps",
    authorName: "Dev Channel",
    providerName: "YouTube",
    thumbnailUrl: "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg",
  });

  // Untrusted thumbnail host is dropped; non-JSON or 404 returns null safely.
  const badThumb = parseYouTubeOEmbedPayload(
    "dQw4w9WgXcQ",
    JSON.stringify({
      title: "Valid title",
      thumbnail_url: "https://evil.example/pixel.png",
    }),
  );
  assert.equal(badThumb?.thumbnailUrl, null);

  assert.equal(
    await fetchYouTubeOEmbedWithDeps("https://youtu.be/dQw4w9WgXcQ", async () => ({
      status: 200,
      contentType: "text/html",
      body: "<html>error</html>",
    })),
    null,
  );
  assert.equal(
    await fetchYouTubeOEmbedWithDeps("https://youtu.be/dQw4w9WgXcQ", async () => ({
      status: 404,
      contentType: "application/json",
      body: "",
    })),
    null,
  );
});

/* ------------------------------------------- Instagram & share-target parsing */

test("share payload parsing prevents combined title+URL or shortcodes from locking descriptions", () => {
  const combined = parseSharePayload({
    title: "",
    text: "Great React tips https://youtu.be/dQw4w9WgXcQ",
    url: "",
  });
  assert.equal(combined.url, "https://youtu.be/dQw4w9WgXcQ");
  assert.equal(combined.title, "Great React tips");
  assert.equal(combined.description, undefined);

  const igUrlOnly = parseSharePayload({
    title: "DHP4LPSQ0",
    text: "https://www.instagram.com/reel/DHP4LPSQ0/?igsh=abc",
    url: "",
  });
  assert.equal(igUrlOnly.url, "https://www.instagram.com/reel/DHP4LPSQ0/?igsh=abc");
  assert.equal(igUrlOnly.title, undefined);
  assert.equal(igUrlOnly.description, undefined);

  const igCaption = parseSharePayload({
    title: "",
    text: "Three habits for deep focus when studying late at night. Save this checklist for exams.\nhttps://www.instagram.com/reel/DHP4LPSQ0/",
    url: "",
  });
  assert.equal(igCaption.url, "https://www.instagram.com/reel/DHP4LPSQ0/");
  assert.match(igCaption.description ?? "", /Three habits for deep focus/);
});

test("Instagram fallback titles are clean platform labels instead of raw shortcodes", () => {
  assert.equal(fallbackTitleFromUrl("https://www.instagram.com/reel/DHP4LPSQ0/"), "Instagram Reel");
  assert.equal(fallbackTitleFromUrl("https://instagram.com/reels/DHP4LPSQ0/"), "Instagram Reel");
  assert.equal(fallbackTitleFromUrl("https://www.instagram.com/p/ABC123xyz/"), "Instagram Post");
  assert.equal(fallbackTitleFromUrl("https://www.instagram.com/tv/XYZ789/"), "Instagram Video");
  assert.equal(fallbackTitleFromUrl("https://www.instagram.com/someuser/"), "Instagram Link");
});

/* ------------------------------------------- Enrichment worker & sparse guard */

test("enrichment worker uses YouTube oEmbed and skips AI calls on URL-only Instagram Reels", async () => {
  const recorded = [];
  const completed = [];
  let generateCalls = 0;

  const jobs = {
    claimJobs: async () => [
      makeEnrichmentJob({
        job_id: "yt-1",
        platform: "youtube",
        resource_type: "reel",
        original_url: "https://www.youtube.com/shorts/dQw4w9WgXcQ",
        title: "youtube.com",
      }),
      makeEnrichmentJob({
        job_id: "ig-1",
        platform: "instagram",
        resource_type: "reel",
        original_url: "https://www.instagram.com/reel/DHP4LPSQ0/",
        title: "Instagram Reel",
        description: "",
      }),
    ],
    recordExtraction: async (_id, _lock, ext) => {
      recorded.push(ext);
      return "recorded";
    },
    completeJob: async (id, _lock, result) => {
      completed.push({ id, result });
      return "completed";
    },
    failJob: async () => "failed",
  };

  let seenPrompt = "";
  const summary = await processEnrichmentJobs(
    {
      jobs,
      fetchYouTubeMetadata: async () => ({
        videoId: "dQw4w9WgXcQ",
        title: "TypeScript 6 Tips",
        authorName: "TS Channel",
        providerName: "YouTube",
        thumbnailUrl: null,
      }),
      extract: async () => ({ status: "skipped", errorCode: "platform_limited" }),
      generate: async ({ prompt }) => {
        generateCalls += 1;
        seenPrompt = prompt;
        return {
          text: JSON.stringify({
            summary: "Short video titled TypeScript 6 Tips by TS Channel.",
            title: "TypeScript 6 Tips",
            description: null,
            type: "reel",
            tags: ["typescript"],
            collection_id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
            new_collection_name: "Should Be Cleared",
          }),
        };
      },
    },
    { limit: 5, userId: "11111111-1111-4111-8111-111111111111", provider: "google_gemini" },
  );

  assert.equal(summary.completed, 2);
  assert.equal(generateCalls, 1, "Instagram URL-only reel must skip AI hallucination");
  assert.match(seenPrompt, /Web Dev/, "existing user collection is passed in prompt");
  assert.match(seenPrompt, /typescript/, "existing user tag is passed in prompt");
  assert.match(seenPrompt, /video transcript\/content was not accessed/i);

  const ytCompleted = completed.find((item) => item.id === "yt-1");
  assert.equal(ytCompleted?.result.collection_id, "cccccccc-cccc-4ccc-8ccc-cccccccccccc");
  assert.equal(ytCompleted?.result.new_collection_name, null);

  const igCompleted = completed.find((item) => item.id === "ig-1");
  assert.equal(igCompleted?.result.insufficient_metadata, true);
  assert.deepEqual(igCompleted?.result.tags, []);
  assert.equal(igCompleted?.result.collection_id, null);
  assert.equal(igCompleted?.result.new_collection_name, null);
});

/* ------------------------------------------- Cron route & ResourceCard UI */

test("AI jobs cron endpoint is protected, scheduled and session-free in proxy", () => {
  assert.equal(isSessionFreePath("/api/internal/ai-jobs/run"), true);

  const route = read("src", "app", "api", "internal", "ai-jobs", "run", "route.ts");
  assert.match(route, /verifyCronAuthorization/);
  assert.match(route, /isEncryptionKeyConfigured/);
  assert.match(route, /processEnrichmentJobsForAllUsers/);
  assert.match(route, /processEmbeddingJobsForAllUsers/);
  assert.match(route, /workerRunning/);
  assert.match(route, /export const dynamic = "force-dynamic"/);

  const vercel = JSON.parse(read("vercel.json"));
  const paths = (vercel.crons ?? []).map((c) => c.path);
  assert.ok(paths.includes("/api/internal/thumbnails/run"));
  assert.ok(paths.includes("/api/internal/ai-jobs/run"));
});

test("ResourceCard shows user description first, then labeled AI summary, then honest placeholder", () => {
  const card = read("src", "components", "shared", "resource-card.tsx");
  assert.match(card, /function CardDescriptionText/);
  assert.match(card, /const userText = description\.trim\(\)/);
  assert.match(card, /const summaryText = aiSummary\?\.trim\(\)/);
  assert.match(card, /AI summary:/);
  assert.match(card, /No description added yet\./);
  assert.equal((card.match(/<CardDescriptionText/g) ?? []).length, 2, "used in both grid and list");
});
