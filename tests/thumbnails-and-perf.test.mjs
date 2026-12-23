// MindVault — Thumbnail System, Privacy, Worker Reliability & Performance Tests
// ---------------------------------------------------------------------------
// Runs with `npm test` without network, database or AI credentials.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { extractReadableContent } from "../src/lib/capture/extract-core.ts";
import { isPublicPath, isSessionFreePath } from "../src/lib/supabase/public-routes.ts";
import { processThumbnailCleanup } from "../src/lib/thumbnails/cleanup-core.ts";
import { verifyCronAuthorization } from "../src/lib/thumbnails/cron-auth.ts";
import { deriveThumbnailFallback } from "../src/lib/thumbnails/fallback.ts";
import {
  buildDirectThumbnailCandidates,
  detectImageMimeFromBytes,
  discoverAndFetchThumbnail,
  fetchSafeImageBytes,
} from "../src/lib/thumbnails/fetch-core.ts";
import {
  PRIVATE_THUMBNAIL_CACHE_CONTROL,
  handlePrivateThumbnailRequest,
} from "../src/lib/thumbnails/thumbnail-delivery-core.ts";
import {
  THUMBNAIL_BUCKET,
  THUMBNAIL_HEIGHT,
  THUMBNAIL_MAX_OUTPUT_BYTES,
  THUMBNAIL_PREFIX,
  THUMBNAIL_WIDTH,
  buildPrivateThumbnailObjectPath,
  buildThumbnailDeliveryUrl,
  deriveYouTubeThumbnailUrl,
  isAllowedImageContentType,
  isCachedThumbnailUrl,
  isPermanentThumbnailError,
  isRetryableImageHttpStatus,
  isSafeThumbnailUrl,
  parseYouTubeVideoId,
  resolveImageCandidateUrl,
} from "../src/lib/thumbnails/thumbnail-url.ts";
import { processThumbnailJobs } from "../src/lib/thumbnails/thumbnail-worker-core.ts";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const read = (...parts) => readFileSync(join(root, ...parts), "utf8");

const USER_A = "11111111-1111-4111-8111-111111111111";
const USER_B = "22222222-2222-4222-8222-222222222222";
const RES_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const HASH_A = "a".repeat(64);
const VALID_DELIVERY_URL = buildThumbnailDeliveryUrl(RES_A, HASH_A, "0123456789ab");
const OLD_PUBLIC_URL = `https://example.supabase.co/storage/v1/object/public/${THUMBNAIL_BUCKET}/${THUMBNAIL_PREFIX}/${HASH_A}.webp`;
const PUBLIC_DNS = async () => [{ address: "93.184.216.34", family: 4 }];
const FAKE_JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1]);
const FAKE_PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const FAKE_GIF = Buffer.from("GIF89a\x01\x00\x01\x00\x00\x00");
const FAKE_WEBP = Buffer.from("RIFF\x24\x00\x00\x00WEBP");

function makeJob(overrides = {}) {
  return {
    job_id: "job-1",
    user_id: USER_A,
    resource_id: RES_A,
    original_url: "https://example.com/article",
    platform: "website",
    resource_type: "article",
    extracted_title: "Example",
    attempt: 1,
    max_attempts: 3,
    lock_token: "lock-1",
    ...overrides,
  };
}

/* ----------------------------------------------------- URL safety & privacy */

test("thumbnail URL policy accepts only local /thumbnails assets and authenticated /api/thumbnails delivery paths", () => {
  assert.ok(VALID_DELIVERY_URL);
  assert.equal(isSafeThumbnailUrl("/thumbnails/react-server.svg"), true);
  assert.equal(isSafeThumbnailUrl(VALID_DELIVERY_URL), true);
  assert.equal(isCachedThumbnailUrl(VALID_DELIVERY_URL), true);

  // Public Supabase Storage URLs and arbitrary remote URLs must be rejected.
  assert.equal(isSafeThumbnailUrl(OLD_PUBLIC_URL), false);
  assert.equal(isCachedThumbnailUrl(OLD_PUBLIC_URL), false);
  assert.equal(isSafeThumbnailUrl("https://evil.example/tracker.png"), false);
  assert.equal(isSafeThumbnailUrl("//evil.example/x.png"), false);
  assert.equal(isSafeThumbnailUrl("/thumbnails/../secret.txt"), false);
  assert.equal(isSafeThumbnailUrl("/api/thumbnails/not-a-uuid"), false);
  assert.equal(isSafeThumbnailUrl("/api/thumbnails/../../secret"), false);
  assert.equal(isSafeThumbnailUrl(null), false);

  // Private object paths must be strictly user-scoped.
  assert.equal(
    buildPrivateThumbnailObjectPath(USER_A, HASH_A),
    `${USER_A}/thumbnails/${HASH_A}.webp`,
  );
  assert.notEqual(
    buildPrivateThumbnailObjectPath(USER_A, HASH_A),
    buildPrivateThumbnailObjectPath(USER_B, HASH_A),
  );
  assert.equal(buildPrivateThumbnailObjectPath("../evil", HASH_A), null);
  assert.equal(buildPrivateThumbnailObjectPath(USER_A, "bad-hash"), null);
});

test("authenticated thumbnail delivery enforces auth, ownership, no-304-before-auth and private cache headers", async () => {
  let downloadCalls = 0;
  const makeDeps = ({ userId = USER_A, ownedHash = HASH_A } = {}) => ({
    getAuthenticatedUserId: async () => userId,
    getOwnedThumbnailHash: async (uid, rid) => (uid === USER_A && rid === RES_A ? ownedHash : null),
    downloadObject: async (uid, hash) => {
      downloadCalls += 1;
      assert.equal(uid, USER_A);
      assert.equal(hash, HASH_A);
      return FAKE_WEBP;
    },
  });

  // Unauthenticated request (even with matching If-None-Match) -> 401, never 304.
  const unauth = await handlePrivateThumbnailRequest(
    RES_A,
    `"${HASH_A}"`,
    makeDeps({ userId: null }),
  );
  assert.equal(unauth.status, 401);
  assert.equal(downloadCalls, 0);

  // Different user requesting USER_A's resource (even with matching ETag) -> 404, never 304.
  const otherUser = await handlePrivateThumbnailRequest(
    RES_A,
    `"${HASH_A}"`,
    makeDeps({ userId: USER_B }),
  );
  assert.equal(otherUser.status, 404);
  assert.equal(downloadCalls, 0);

  // Arbitrary path / non-UUID -> 400.
  const badId = await handlePrivateThumbnailRequest(
    `${USER_A}/thumbnails/${HASH_A}.webp`,
    null,
    makeDeps(),
  );
  assert.equal(badId.status, 400);
  assert.equal(downloadCalls, 0);

  // Authenticated owner with matching ETag -> 304 without downloading from Storage.
  const notModified = await handlePrivateThumbnailRequest(RES_A, `"${HASH_A}"`, makeDeps());
  assert.equal(notModified.status, 304);
  assert.equal(notModified.headers.get("etag"), `"${HASH_A}"`);
  assert.equal(notModified.headers.get("cache-control"), PRIVATE_THUMBNAIL_CACHE_CONTROL);
  assert.equal(notModified.headers.get("vary"), "Cookie");
  assert.equal(downloadCalls, 0);

  // Authenticated owner cache miss -> 200 WebP with strict private headers.
  const ok = await handlePrivateThumbnailRequest(RES_A, null, makeDeps());
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get("content-type"), "image/webp");
  assert.equal(ok.headers.get("x-content-type-options"), "nosniff");
  assert.equal(ok.headers.get("cache-control"), PRIVATE_THUMBNAIL_CACHE_CONTROL);
  assert.equal(ok.headers.get("vary"), "Cookie");
  assert.equal(ok.headers.get("etag"), `"${HASH_A}"`);
  assert.equal(downloadCalls, 1);

  // Proxy rules: /api/thumbnails/ stays authenticated; cron route skips cookie redirect.
  assert.equal(isPublicPath(`/api/thumbnails/${RES_A}`), false);
  assert.equal(isSessionFreePath(`/api/thumbnails/${RES_A}`), false);
  assert.equal(isSessionFreePath("/api/internal/thumbnails/run"), true);
});

test("reference-aware cleanup deletes only unreferenced objects and retries storage failures", async () => {
  const deleted = [];
  const outcomes = [];

  const summary = await processThumbnailCleanup({
    claimCleanupJobs: async () => [
      {
        job_id: "c-1",
        user_id: USER_A,
        hash: HASH_A,
        object_path: `${USER_A}/thumbnails/${HASH_A}.webp`,
        lock_token: "l-1",
      },
      {
        job_id: "c-2",
        user_id: USER_B,
        hash: HASH_A,
        object_path: `${USER_B}/thumbnails/${HASH_A}.webp`,
        lock_token: "l-2",
      },
    ],
    deleteObject: async (path) => {
      if (path.startsWith(USER_B)) throw new Error("storage down");
      deleted.push(path);
    },
    completeCleanupJob: async (id) => {
      outcomes.push(["complete", id]);
      return "completed";
    },
    failCleanupJob: async (id, _lock, code) => {
      outcomes.push(["fail", id, code]);
      return "retrying";
    },
  });

  assert.deepEqual(deleted, [`${USER_A}/thumbnails/${HASH_A}.webp`]);
  assert.deepEqual(outcomes, [
    ["complete", "c-1"],
    ["fail", "c-2", "storage_error"],
  ]);
  assert.deepEqual(summary, { claimed: 2, deleted: 1, retrying: 1, failed: 0, errors: 0 });
});

/* ----------------------------------------------------- Cron authentication */

test("cron authentication uses constant-time check and fails closed when missing or invalid", () => {
  const secret = "s".repeat(32);
  assert.deepEqual(verifyCronAuthorization(`Bearer ${secret}`, secret), { ok: true });
  assert.deepEqual(verifyCronAuthorization(`bearer ${secret}`, secret), { ok: true });

  // Wrong secret, missing header, wrong scheme, missing/short secret.
  assert.equal(verifyCronAuthorization(`Bearer ${"x".repeat(32)}`, secret).ok, false);
  assert.equal(verifyCronAuthorization(`Bearer ${"x".repeat(32)}`, secret).status, 401);
  assert.equal(verifyCronAuthorization(null, secret).status, 401);
  assert.equal(verifyCronAuthorization(`Basic ${secret}`, secret).status, 401);
  assert.equal(verifyCronAuthorization(`Bearer ${secret}`, "").status, 503);
  assert.equal(verifyCronAuthorization(`Bearer ${secret}`, "short").status, 503);
});

/* --------------------------------------------------- YouTube & metadata */

test("YouTube video id parsing and direct thumbnail derivation support standard link forms", () => {
  const id = "dQw4w9WgXcQ";
  assert.equal(parseYouTubeVideoId(`https://www.youtube.com/watch?v=${id}`), id);
  assert.equal(parseYouTubeVideoId(`https://youtu.be/${id}?t=12`), id);
  assert.equal(parseYouTubeVideoId(`https://youtube.com/shorts/${id}`), id);
  assert.equal(parseYouTubeVideoId(`https://m.youtube.com/live/${id}`), id);
  assert.equal(parseYouTubeVideoId(`https://www.youtube.com/embed/${id}`), id);
  assert.equal(parseYouTubeVideoId("https://youtube.com/watch?v=short"), null);
  assert.equal(parseYouTubeVideoId("https://evil.com/watch?v=dQw4w9WgXcQ"), null);
  assert.equal(
    deriveYouTubeThumbnailUrl(`https://youtu.be/${id}`),
    `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
  );
  assert.equal(buildDirectThumbnailCandidates(`https://youtu.be/${id}`).length, 2);
});

test("image candidate URL resolver blocks dangerous schemes, internal hosts and private IPs", () => {
  assert.deepEqual(resolveImageCandidateUrl("https://example.com/post", "/img/cover.jpg"), {
    ok: true,
    url: "https://example.com/img/cover.jpg",
  });
  assert.equal(
    resolveImageCandidateUrl("https://example.com", "data:image/png;base64,abc").ok,
    false,
  );
  assert.equal(resolveImageCandidateUrl("https://example.com", "javascript:alert(1)").ok, false);
  assert.equal(
    resolveImageCandidateUrl("https://example.com", "http://127.0.0.1/secret.png").ok,
    false,
  );
  assert.equal(
    resolveImageCandidateUrl("https://example.com", "http://169.254.169.254/latest/meta-data").ok,
    false,
  );
  assert.equal(isAllowedImageContentType("image/webp; charset=binary"), true);
  assert.equal(isAllowedImageContentType("image/svg+xml"), false);
  assert.equal(isAllowedImageContentType("text/html"), false);
});

test("HTML metadata extraction captures og:image, twitter:image and link image_src", () => {
  const og = extractReadableContent(
    '<html><head><meta property="og:image" content="https://cdn.example.com/a.jpg"><meta name="twitter:image" content="https://cdn.example.com/b.jpg"></head><body>Hi</body></html>',
    "text/html",
  );
  assert.equal(og.imageUrl, "https://cdn.example.com/a.jpg");
  assert.equal(og.imageSource, "og_image");

  const tw = extractReadableContent(
    '<html><head><meta name="twitter:image" content="/cover.webp"></head><body>Hi</body></html>',
    "text/html",
  );
  assert.equal(tw.imageUrl, "/cover.webp");
  assert.equal(tw.imageSource, "twitter_image");

  const link = extractReadableContent(
    '<html><head><link rel="image_src" href="/legacy.png"></head><body>Hi</body></html>',
    "text/html",
  );
  assert.equal(link.imageUrl, "/legacy.png");
  assert.equal(link.imageSource, "image_src");
});

/* ------------------------------------------- Level 2 & 3 fallback strategy */

test("deterministic thumbnail fallbacks cover key topics and degrade to resource type", () => {
  const code = deriveThumbnailFallback({
    type: "article",
    title: "TypeScript generics guide",
    seed: "id-1",
  });
  assert.equal(code.source, "topic");
  assert.equal(code.topic, "code");

  const science = deriveThumbnailFallback({
    type: "pdf",
    title: "Linear algebra and calculus notes",
    seed: "id-2",
  });
  assert.equal(science.source, "topic");
  assert.equal(science.topic, "science");

  const islamic = deriveThumbnailFallback({
    type: "video",
    title: "Understanding Tafsir and Hadith",
    seed: "id-3",
  });
  assert.equal(islamic.source, "topic");
  assert.equal(islamic.topic, "islamic");

  const sparse = deriveThumbnailFallback({
    type: "book",
    title: "Untitled",
    tags: [],
    seed: "id-4",
  });
  assert.equal(sparse.source, "type");
  assert.equal(sparse.topic, null);
  assert.equal(sparse.label, "Book");

  assert.deepEqual(
    deriveThumbnailFallback({ type: "article", title: "TypeScript generics guide", seed: "id-1" }),
    code,
  );
});

/* --------------------------------------------------- safe binary fetching */

test("magic-byte detection validates real image signatures and rejects disguised HTML/SVG", () => {
  assert.equal(detectImageMimeFromBytes(FAKE_JPEG), "image/jpeg");
  assert.equal(detectImageMimeFromBytes(FAKE_PNG), "image/png");
  assert.equal(detectImageMimeFromBytes(FAKE_GIF), "image/gif");
  assert.equal(detectImageMimeFromBytes(FAKE_WEBP), "image/webp");
  assert.equal(detectImageMimeFromBytes(Buffer.from("<svg><script></script></svg>")), null);
  assert.equal(detectImageMimeFromBytes(Buffer.from("<!doctype html><html>")), null);
});

test("safe image fetcher blocks private DNS, bad redirects, spoofed content types and timeouts", async () => {
  const privateDns = await fetchSafeImageBytes(
    { url: "https://rebind.example/img.jpg", source: "og_image" },
    {
      lookupAll: async () => [
        { address: "93.184.216.34", family: 4 },
        { address: "127.0.0.1", family: 4 },
      ],
      fetchBinary: async () => {
        throw new Error("must not fetch");
      },
    },
  );
  assert.deepEqual(privateDns, {
    status: "failed",
    errorCode: "blocked_image_url",
    retryable: false,
  });

  const badRedirect = await fetchSafeImageBytes(
    { url: "https://example.com/start.jpg", source: "og_image" },
    {
      lookupAll: PUBLIC_DNS,
      fetchBinary: async () => ({
        status: 302,
        headers: { location: "http://169.254.169.254/latest/meta-data" },
        body: new Uint8Array(0),
      }),
    },
  );
  assert.deepEqual(badRedirect, {
    status: "failed",
    errorCode: "blocked_image_url",
    retryable: false,
  });

  const disguisedHtml = await fetchSafeImageBytes(
    { url: "https://example.com/fake.jpg", source: "og_image" },
    {
      lookupAll: PUBLIC_DNS,
      fetchBinary: async () => ({
        status: 200,
        headers: { "content-type": "image/jpeg" },
        body: Buffer.from("<html>not an image at all</html>"),
      }),
    },
  );
  assert.deepEqual(disguisedHtml, {
    status: "failed",
    errorCode: "unsupported_content_type",
    retryable: false,
  });

  const encoded = await fetchSafeImageBytes(
    { url: "https://example.com/zip.jpg", source: "og_image" },
    {
      lookupAll: PUBLIC_DNS,
      fetchBinary: async () => ({
        status: 200,
        headers: { "content-type": "image/jpeg", "content-encoding": "gzip" },
        body: FAKE_JPEG,
      }),
    },
  );
  assert.deepEqual(encoded, {
    status: "failed",
    errorCode: "unsupported_content_encoding",
    retryable: false,
  });

  const timeout = await fetchSafeImageBytes(
    { url: "https://example.com/slow.jpg", source: "og_image" },
    {
      lookupAll: PUBLIC_DNS,
      fetchBinary: async () => {
        const err = new Error("timeout");
        err.code = "timeout";
        throw err;
      },
    },
  );
  assert.deepEqual(timeout, { status: "failed", errorCode: "timeout", retryable: true });
});

test("thumbnail discovery prefers YouTube fallback to mqdefault and skips restricted platforms", async () => {
  const seen = [];
  const yt = await discoverAndFetchThumbnail("https://www.youtube.com/watch?v=dQw4w9WgXcQ", {
    lookupAll: PUBLIC_DNS,
    fetchBinary: async ({ url }) => {
      seen.push(url);
      if (url.endsWith("hqdefault.jpg"))
        return { status: 404, headers: {}, body: new Uint8Array(0) };
      return { status: 200, headers: { "content-type": "image/jpeg" }, body: FAKE_JPEG };
    },
  });
  assert.equal(yt.status, "downloaded");
  assert.equal(yt.source, "youtube");
  assert.equal(seen.length, 2);
  assert.ok(seen[1].endsWith("mqdefault.jpg"));

  const restricted = await discoverAndFetchThumbnail("https://www.instagram.com/reel/abc/", {
    lookupAll: PUBLIC_DNS,
    extractMetadata: async () => ({ status: "skipped", errorCode: "platform_limited" }),
  });
  assert.deepEqual(restricted, { status: "skipped", errorCode: "platform_limited" });
});

test("error classification treats permanent and processor_unavailable errors as non-retryable", () => {
  assert.equal(isRetryableImageHttpStatus(429), true);
  assert.equal(isRetryableImageHttpStatus(503), true);
  assert.equal(isRetryableImageHttpStatus(404), false);
  assert.equal(isPermanentThumbnailError("http_not_found"), true);
  assert.equal(isPermanentThumbnailError("blocked_image_url"), true);
  assert.equal(isPermanentThumbnailError("processor_unavailable"), true);
  assert.equal(isPermanentThumbnailError("timeout"), false);
});

/* ------------------------------------------- processor (real sharp check) */

test("image processor resizes to 320x180 WebP under max size, computes SHA-256 and reports unavailable processor", async () => {
  const sharpMod = await import("sharp");
  const sharp = sharpMod.default ?? sharpMod;
  const { processThumbnailImage } = await import("../src/lib/thumbnails/processor-core.ts");

  const validSource = await sharp({
    create: { width: 640, height: 360, channels: 3, background: { r: 62, g: 108, b: 224 } },
  })
    .jpeg()
    .toBuffer();

  const ok = await processThumbnailImage(validSource);
  assert.equal(ok.ok, true);
  if (ok.ok) {
    assert.equal(ok.width, THUMBNAIL_WIDTH);
    assert.equal(ok.height, THUMBNAIL_HEIGHT);
    assert.equal(ok.contentType, "image/webp");
    assert.ok(ok.bytes.byteLength > 0 && ok.bytes.byteLength <= THUMBNAIL_MAX_OUTPUT_BYTES);
    assert.match(ok.hash, /^[a-f0-9]{64}$/);
  }

  const tinySource = await sharp({
    create: { width: 16, height: 16, channels: 3, background: { r: 255, g: 0, b: 0 } },
  })
    .png()
    .toBuffer();
  assert.deepEqual(await processThumbnailImage(tinySource), {
    ok: false,
    errorCode: "image_too_small",
  });
  assert.deepEqual(await processThumbnailImage(Buffer.from("not an image")), {
    ok: false,
    errorCode: "invalid_image",
  });

  // Unavailable processor reports error code cleanly.
  const originalError = console.error;
  const logged = [];
  console.error = (...args) => logged.push(args.join(" "));
  try {
    const missing = await processThumbnailImage(validSource, { loadProcessor: async () => null });
    assert.deepEqual(missing, { ok: false, errorCode: "processor_unavailable" });
    assert.ok(logged.some((line) => line.includes("processor_unavailable")));
  } finally {
    console.error = originalError;
  }
});

/* ------------------------------------------------- background worker core */

test("thumbnail worker uploads privately, skips 404s, isolates failures and stops early on processor_unavailable", async () => {
  const calls = [];
  let claimLimit = 0;

  const jobs = {
    claimJobs: async ({ limit }) => {
      claimLimit = limit;
      return [
        makeJob({ job_id: "j-ok", original_url: "https://example.com/ok" }),
        makeJob({ job_id: "j-skip", original_url: "https://example.com/404" }),
        makeJob({ job_id: "j-temp", original_url: "https://example.com/slow" }),
      ];
    },
    uploadThumbnail: async (userId, resourceId, hash) => {
      calls.push(["upload", userId, resourceId, hash]);
      return VALID_DELIVERY_URL;
    },
    completeJob: async (input) => {
      calls.push(["complete", input.jobId, input.status, input.errorCode ?? null]);
      return "completed";
    },
    failJob: async (jobId, _lock, errorCode, permanent) => {
      calls.push(["fail", jobId, errorCode, permanent]);
      return permanent ? "failed" : "retrying";
    },
  };

  const summary = await processThumbnailJobs(
    {
      jobs,
      fetchImage: async (url) => {
        if (url.endsWith("/ok")) {
          return {
            status: "downloaded",
            source: "og_image",
            url,
            contentType: "image/jpeg",
            bytes: FAKE_JPEG,
          };
        }
        if (url.endsWith("/404")) {
          return { status: "failed", errorCode: "http_not_found", retryable: false };
        }
        return { status: "failed", errorCode: "timeout", retryable: true };
      },
      processImage: async () => ({
        ok: true,
        bytes: Buffer.from("RIFF\x24\x00\x00\x00WEBP"),
        contentType: "image/webp",
        hash: HASH_A,
        width: THUMBNAIL_WIDTH,
        height: THUMBNAIL_HEIGHT,
      }),
    },
    { limit: 99, maxLimit: 5, userId: USER_A },
  );

  assert.equal(claimLimit, 5);
  assert.deepEqual(summary, {
    claimed: 3,
    completed: 1,
    skipped: 1,
    retrying: 1,
    failed: 0,
    ignored: 0,
    errors: 0,
    processorUnavailable: false,
  });
  assert.deepEqual(calls, [
    ["upload", USER_A, RES_A, HASH_A],
    ["complete", "j-ok", "ready", null],
    ["complete", "j-skip", "skipped", "http_not_found"],
    ["fail", "j-temp", "timeout", false],
  ]);

  // Processor unavailable halts the batch immediately without retrying remaining jobs.
  const haltedCalls = [];
  const halted = await processThumbnailJobs(
    {
      jobs: {
        claimJobs: async () => [makeJob({ job_id: "h-1" }), makeJob({ job_id: "h-2" })],
        uploadThumbnail: async () => {
          throw new Error("must not upload");
        },
        completeJob: async () => "ignored",
        failJob: async (id, _lock, code, permanent) => {
          haltedCalls.push([id, code, permanent]);
          return "failed";
        },
      },
      fetchImage: async (url) => ({
        status: "downloaded",
        source: "og_image",
        url,
        contentType: "image/jpeg",
        bytes: FAKE_JPEG,
      }),
      processImage: async () => ({ ok: false, errorCode: "processor_unavailable" }),
    },
    { limit: 2, userId: null },
  );
  assert.equal(halted.processorUnavailable, true);
  assert.equal(halted.failed, 1);
  assert.deepEqual(haltedCalls, [["h-1", "processor_unavailable", true]]);
});

/* ------------------------------ migrations, cron config & wiring contracts */

test("private thumbnail migration flips bucket private, adds reference-aware cleanup and bounded backfill", () => {
  const sql = read("supabase", "migrations", "20261223120000_private_thumbnails_and_worker.sql");
  assert.match(sql, /set public = false/);
  assert.match(sql, /resource_thumbnails_select_own/);
  assert.match(sql, /create table if not exists public\.thumbnail_cleanup_queue/);
  assert.doesNotMatch(sql, /user_id uuid not null references auth\.users/);
  assert.match(
    sql,
    /not exists \(\s*select 1\s*from public\.resources r\s*where r\.user_id = q\.user_id\s*and r\.thumbnail_hash = q\.hash/i,
  );
  assert.match(sql, /enqueue_missing_thumbnails/);
  assert.match(sql, /p_thumbnail_url like '\/api\/thumbnails\/'/);
  assert.match(
    sql,
    /revoke all on table public\.thumbnail_cleanup_queue from public, anon, authenticated/,
  );
  assert.match(sql, /grant execute on function public\.claim_thumbnail_cleanup_jobs/);

  const vercel = JSON.parse(read("vercel.json"));
  assert.equal(vercel.crons?.[0]?.path, "/api/internal/thumbnails/run");
  assert.ok(vercel.crons?.[0]?.schedule);

  const cronRoute = read("src", "app", "api", "internal", "thumbnails", "run", "route.ts");
  assert.match(cronRoute, /verifyCronAuthorization/);
  assert.match(cronRoute, /export const dynamic = "force-dynamic"/);
  assert.match(cronRoute, /workerRunning/);
  assert.match(cronRoute, /runScheduledThumbnailMaintenance/);

  const pkg = JSON.parse(read("package.json"));
  assert.ok(pkg.dependencies.sharp, "sharp is a direct production dependency");
});

test("library queries use safe thumbnail policy and deterministic id tie-breakers", () => {
  const queries = read("src", "features", "library", "queries.ts");
  assert.match(queries, /isSafeThumbnailUrl\(row\.thumbnail_url\)/);
  assert.match(
    queries,
    /\.order\("saved_at", \{ ascending: true \}\)\.order\("id", \{ ascending: true \}\)/,
  );
  assert.match(
    queries,
    /\.order\("saved_at", \{ ascending: false \}\)\.order\("id", \{ ascending: false \}\)/,
  );
  assert.match(
    queries,
    /\.order\("updated_at", \{ ascending: false \}\)\.order\("id", \{ ascending: false \}\)/,
  );
  assert.match(
    queries,
    /\.order\("title", \{ ascending: true, nullsFirst: false \}\)\s*\.order\("id", \{ ascending: true \}\)/,
  );
  assert.match(queries, /export async function listResourceOptions/);
});

test("pages eliminate sequential waterfalls and ResourceCard avoids dialog re-renders", () => {
  const highlights = read("src", "app", "(app)", "highlights", "page.tsx");
  assert.match(highlights, /Promise\.allSettled/);
  assert.match(highlights, /listResourceOptions/);

  const reminders = read("src", "app", "(app)", "reminders", "page.tsx");
  assert.match(reminders, /Promise\.allSettled/);
  assert.match(reminders, /listResourceOptions/);

  const detail = read("src", "app", "(app)", "resources", "[id]", "page.tsx");
  assert.match(
    detail,
    /getNotesForResource\(resourceId\),\s*getHighlightsForResource\(resourceId\),\s*getRemindersForResource\(resourceId\),\s*getResourceShares\(resourceId\),\s*getRelatedResources\(resourceId, 4\)/,
  );

  const card = read("src", "components", "shared", "resource-card.tsx");
  assert.match(card, /useLibraryData/);
  assert.match(card, /React\.memo/);
  assert.match(card, /ResourceThumbnail/);

  const thumbnail = read("src", "components", "shared", "resource-thumbnail.tsx");
  assert.match(thumbnail, /onError=\{\(\) => setFailedSrc\(src\)\}/);
  assert.match(thumbnail, /width=\{THUMBNAIL_WIDTH\}/);
  assert.match(thumbnail, /height=\{THUMBNAIL_HEIGHT\}/);

  const actions = read("src", "features", "library", "actions.ts");
  assert.match(actions, /scheduleThumbnailProcessing\(userId\)/);
  assert.match(actions, /processThumbnailJobsForUser/);

  const browser = read("src", "features", "library", "resource-browser.tsx");
  assert.match(browser, /const delay = discreteChanged \? 0 : 300;/);
});
