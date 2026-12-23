// MindVault Phase 5 — search, embeddings and hybrid ranking unit tests
// ---------------------------------------------------------------------------
// Run with: npm test (node --import tsx --test tests/)
//
// These tests need no network, database or real provider keys. Provider SDK
// calls, database RPCs and resource hydration are injected fakes.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  SEARCH_MODE_COOKIE,
  buildSearchUrl,
  createDefaultSearchFilters,
  isSearchMode,
  isValidDateOnly,
  isValidUuid,
  parseSearchQueryString,
  parseSearchUrlParams,
  utcDayEndExclusive,
  utcDayStart,
} from "../src/features/search/params.ts";
import { searchInputSchema } from "../src/features/search/schemas.ts";
import { parseSearchRpcRows, runSearch } from "../src/features/search/search-core.ts";
import { describeFailureCode, getSemanticAvailability } from "../src/lib/embeddings/readiness.ts";
import {
  emptyEmbeddingStatus,
  isMissingEmbeddingStorageError,
  parseEmbeddingStatusRows,
} from "../src/lib/embeddings/status-utils.ts";
import { QueryEmbeddingCache } from "../src/lib/embeddings/query-cache.ts";
import { formatEmbeddingVector, isValidVectorLiteral } from "../src/lib/embeddings/vector.ts";
import {
  EMBEDDING_MAX_CONTENT_CHARS,
  EMBEDDING_MAX_QUERY_CHARS,
  EMBEDDING_CONFIG,
} from "../src/lib/embeddings/config.ts";
import { createGeminiEmbeddingAdapter } from "../src/lib/embeddings/providers/gemini.ts";
import { processEmbeddingJobs } from "../src/lib/embeddings/embedding-worker-core.ts";
import { AIError } from "../src/lib/ai/errors.ts";
import { getDefaultModel } from "../src/lib/ai/registry.ts";
import { resetRateLimiter } from "../src/lib/ai/rate-limit.ts";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SRC_ROOT = join(REPO_ROOT, "src");
const MIGRATIONS_ROOT = join(REPO_ROOT, "supabase", "migrations");
const PHASE5_MIGRATION = "20261222012000_phase5_search_embeddings.sql";
const PHASE6_MIGRATION = "20261222013000_phase6_ask_rag.sql";
const PHASE7_MIGRATION = "20261222014000_phase7_knowledge_workspace.sql";
const PHASE8_MIGRATION = "20261222015000_phase8_sharing_hardening.sql";
const CORRECTIVE_MIGRATION = "20261222016000_corrective_hardening.sql";
const PHASE9_MIGRATION = "20261222017000_phase9_intelligent_capture.sql";
const PHASE9_DUPLICATE_HARDENING_MIGRATION =
  "20261222018000_phase9_duplicate_resource_hardening.sql";
const PHASE11_MIGRATION = "20261223000000_phase11_intelligent_rediscovery.sql";

const TEST_USER = "11111111-1111-4111-8111-111111111111";
const TEST_KEY = "test-key-not-a-real-credential";
const UUID_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const UUID_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

function readSource(...segments) {
  return readFileSync(join(SRC_ROOT, ...segments), "utf8");
}

function fakeFilters(overrides = {}) {
  return { ...createDefaultSearchFilters(), ...overrides };
}

function fakeSummary(overrides = {}) {
  const status = {
    ...emptyEmbeddingStatus(true),
    totalCount: 1,
    readyCount: 1,
    ...(overrides.status ?? {}),
  };
  return {
    activeProvider: "google_gemini",
    activeProviderDisplayName: "Google Gemini",
    answerModelId: "gemini-3.5-flash-lite",
    answerModelDisplayName: "Gemini 3.5 Flash-Lite",
    config: EMBEDDING_CONFIG,
    embeddingModelDisplayName: "Gemini Embedding 001",
    status,
    credentialConfigured: true,
    encryptionConfigured: true,
    ...overrides,
    ...(overrides.status ? { status } : {}),
  };
}

function fakeResource(id) {
  return {
    id,
    title: `Resource ${id}`,
    description: "",
    url: "https://example.com",
    platform: "website",
    type: "article",
    collectionId: null,
    collectionIds: [],
    tags: [],
    savedAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    favorite: false,
    status: "unread",
    progress: 0,
    thumbnail: null,
  };
}

function makeSearchDeps(overrides = {}) {
  const calls = {
    keyword: [],
    semantic: [],
    hybrid: [],
    queryEmbedding: [],
    queryEmbeddingProvider: [],
    hydrate: [],
    fallback: [],
    settings: 0,
  };
  const deps = {
    keyword: async (args) => {
      calls.keyword.push(args);
      return [
        { resource_id: UUID_A, score: 0.9, total_count: 2 },
        { resource_id: UUID_B, score: 0.4, total_count: 2 },
      ];
    },
    semantic: async (args) => {
      calls.semantic.push(args);
      return [{ resource_id: UUID_A, score: 0.8, total_count: 1 }];
    },
    hybrid: async (args) => {
      calls.hybrid.push(args);
      return [
        { resource_id: UUID_B, score: 0.03, total_count: 2 },
        { resource_id: UUID_A, score: 0.02, total_count: 2 },
      ];
    },
    getQueryEmbedding: async (query, config) => {
      calls.queryEmbedding.push(query);
      calls.queryEmbeddingProvider.push(config.provider);
      return "[0.1,0.2]";
    },
    loadEmbeddingSettings: async () => {
      calls.settings += 1;
      return fakeSummary();
    },
    hydrateResources: async (ids) => {
      calls.hydrate.push(ids);
      return ids.map(fakeResource);
    },
    fallbackKeyword: async (input) => {
      calls.fallback.push(input);
      return { resources: [fakeResource(UUID_A)], total: 1 };
    },
    ...overrides,
  };
  return { deps, calls };
}

// ---------------------------------------------------------------------------
// URL parameters and validation
// ---------------------------------------------------------------------------

test("search URL parsing defaults to hybrid + relevance and sanitizes stale values", () => {
  const defaults = parseSearchUrlParams({});
  assert.equal(defaults.query, "");
  assert.equal(defaults.mode, "hybrid");
  assert.deepEqual(defaults.filters, createDefaultSearchFilters());

  const sanitized = parseSearchUrlParams({
    q: ["  react hooks  ", "ignored"],
    mode: "bogus",
    type: "invalid",
    collection: "not-a-uuid",
    tag: "also-not-a-uuid",
    favorite: "yes",
    status: "unknown",
    sort: "random",
    from: "2026-02-31",
    to: "not-a-date",
  });
  assert.equal(sanitized.query, "react hooks");
  assert.equal(sanitized.mode, "hybrid");
  assert.equal(sanitized.filters.type, "all");
  assert.equal(sanitized.filters.collectionId, "all");
  assert.equal(sanitized.filters.tagId, "all");
  assert.equal(sanitized.filters.favoritesOnly, false);
  assert.equal(sanitized.filters.status, "all");
  assert.equal(sanitized.filters.sort, "relevance");
  assert.equal(sanitized.filters.savedFrom, null);
  assert.equal(sanitized.filters.savedTo, null);
});

test("search URL parsing accepts valid filters, swaps reversed dates and caps query length", () => {
  const parsed = parseSearchUrlParams({
    q: "x".repeat(500),
    mode: "semantic",
    type: "video",
    collection: UUID_A,
    tag: UUID_B,
    favorite: "1",
    status: "learning",
    sort: "newest",
    from: "2026-06-10",
    to: "2026-06-01",
  });
  assert.equal(parsed.query.length, 200);
  assert.equal(parsed.mode, "semantic");
  assert.equal(parsed.filters.type, "video");
  assert.equal(parsed.filters.collectionId, UUID_A);
  assert.equal(parsed.filters.tagId, UUID_B);
  assert.equal(parsed.filters.favoritesOnly, true);
  assert.equal(parsed.filters.status, "learning");
  assert.equal(parsed.filters.sort, "newest");
  assert.equal(parsed.filters.savedFrom, "2026-06-01");
  assert.equal(parsed.filters.savedTo, "2026-06-10");
});

test("buildSearchUrl omits defaults and round-trips through query-string parsing", () => {
  assert.equal(buildSearchUrl("", "hybrid", createDefaultSearchFilters()), "/search");
  assert.equal(
    buildSearchUrl("  react  ", "keyword", createDefaultSearchFilters()),
    "/search?q=react&mode=keyword",
  );
  const filters = fakeFilters({
    type: "pdf",
    collectionId: UUID_A,
    tagId: UUID_B,
    favoritesOnly: true,
    status: "archived",
    sort: "title",
    savedFrom: "2026-01-01",
    savedTo: "2026-01-31",
  });
  const url = buildSearchUrl("notes", "semantic", filters);
  assert.match(url, /^\/search\?/);
  const parsed = parseSearchQueryString(url.slice("/search".length));
  assert.equal(parsed.query, "notes");
  assert.equal(parsed.mode, "semantic");
  assert.deepEqual(parsed.filters, filters);
});

test("date, UUID and mode helpers reject malformed input", () => {
  assert.equal(isValidDateOnly("2024-02-29"), true);
  assert.equal(isValidDateOnly("2025-02-29"), false);
  assert.equal(isValidDateOnly("2026-13-01"), false);
  assert.equal(isValidDateOnly("2026-1-1"), false);
  assert.equal(isValidUuid(UUID_A), true);
  assert.equal(isValidUuid("all"), false);
  assert.equal(isValidUuid("'; drop table resources; --"), false);
  assert.equal(isSearchMode("hybrid"), true);
  assert.equal(isSearchMode("fuzzy"), false);
  assert.equal(SEARCH_MODE_COOKIE, "mindvault_search_mode");
  assert.equal(utcDayStart("2026-03-05"), "2026-03-05T00:00:00.000Z");
  assert.equal(utcDayStart("bad"), null);
  assert.equal(utcDayEndExclusive("2026-03-05"), "2026-03-06T00:00:00.000Z");
  assert.equal(utcDayEndExclusive("2026-12-31"), "2027-01-01T00:00:00.000Z");
  assert.equal(utcDayEndExclusive(null), null);
});

test("search input schema validates modes, identifiers, dates and bounds", () => {
  const valid = searchInputSchema.safeParse({
    query: "  machine learning  ",
    mode: "hybrid",
    filters: fakeFilters({ savedFrom: "2026-01-01", savedTo: "2026-01-31" }),
    offset: 24,
    limit: 24,
  });
  assert.equal(valid.success, true);
  assert.equal(valid.data.query, "machine learning");

  const invalidCases = [
    { query: "   ", mode: "hybrid", filters: fakeFilters() },
    { query: "x".repeat(201), mode: "hybrid", filters: fakeFilters() },
    { query: "x", mode: "magic", filters: fakeFilters() },
    { query: "x", mode: "hybrid", filters: fakeFilters({ collectionId: "bad" }) },
    { query: "x", mode: "hybrid", filters: fakeFilters({ type: "tweet" }) },
    { query: "x", mode: "hybrid", filters: fakeFilters({ status: "deleted" }) },
    { query: "x", mode: "hybrid", filters: fakeFilters({ sort: "random" }) },
    { query: "x", mode: "hybrid", filters: fakeFilters({ savedFrom: "2026-02-30" }) },
    {
      query: "x",
      mode: "hybrid",
      filters: fakeFilters({ savedFrom: "2026-02-02", savedTo: "2026-02-01" }),
    },
    { query: "x", mode: "hybrid", filters: fakeFilters(), offset: -1 },
    { query: "x", mode: "hybrid", filters: fakeFilters(), limit: 49 },
  ];
  for (const input of invalidCases) {
    assert.equal(searchInputSchema.safeParse(input).success, false, JSON.stringify(input));
  }
});

// ---------------------------------------------------------------------------
// Embedding configuration, readiness, cache and vectors
// ---------------------------------------------------------------------------

test("embedding contract is independent from Phase 4 generation defaults", () => {
  assert.equal(EMBEDDING_CONFIG.provider, "google_gemini");
  assert.equal(EMBEDDING_CONFIG.model, "gemini-embedding-001");
  assert.equal(EMBEDDING_CONFIG.embeddingVersion, 1);
  assert.equal(EMBEDDING_CONFIG.dimensions, 768);
  assert.equal(EMBEDDING_CONFIG.documentTaskType, "RETRIEVAL_DOCUMENT");
  assert.equal(EMBEDDING_CONFIG.queryTaskType, "RETRIEVAL_QUERY");
  assert.equal(EMBEDDING_CONFIG.similarityOperator, "<=>");
  assert.equal(EMBEDDING_CONFIG.indexType, "hnsw");
  assert.equal(EMBEDDING_MAX_CONTENT_CHARS, 6000);
  assert.equal(EMBEDDING_MAX_QUERY_CHARS, 200);

  // Phase 4 text-generation defaults must remain unchanged.
  assert.equal(getDefaultModel("google_gemini").id, "gemini-3.5-flash-lite");
  assert.equal(getDefaultModel("nvidia_nemotron").id, "nvidia/nemotron-3.5-lightning-30b-a3b");

  const configSource = readSource("lib", "embeddings", "config.ts");
  assert.equal(/lib\/ai\/registry/.test(configSource), false);
});

test("semantic availability reports every degradation state with safe messages", () => {
  const storage = getSemanticAvailability(
    fakeSummary({ status: { ...emptyEmbeddingStatus(false) } }),
  );
  assert.equal(storage.available, false);
  assert.equal(storage.code, "storage_not_ready");

  const encryption = getSemanticAvailability(fakeSummary({ encryptionConfigured: false }));
  assert.equal(encryption.code, "encryption_not_configured");
  assert.equal(encryption.available, false);

  const credential = getSemanticAvailability(fakeSummary({ credentialConfigured: false }));
  assert.equal(credential.code, "credential_missing");
  assert.equal(credential.canProcess, false);

  const none = getSemanticAvailability(fakeSummary({ status: { ...emptyEmbeddingStatus(true) } }));
  assert.equal(none.code, "no_embeddings");
  assert.equal(none.available, false);

  const pending = getSemanticAvailability(
    fakeSummary({
      status: {
        ...emptyEmbeddingStatus(true),
        totalCount: 3,
        pendingCount: 2,
        queuedJobs: 2,
      },
    }),
  );
  assert.equal(pending.code, "embeddings_pending");
  assert.equal(pending.available, false);
  assert.equal(pending.canProcess, true);

  const failed = getSemanticAvailability(
    fakeSummary({
      status: {
        ...emptyEmbeddingStatus(true),
        totalCount: 2,
        failedCount: 2,
        failedJobs: 2,
        lastFailureCode: "invalid_api_key",
      },
    }),
  );
  assert.equal(failed.code, "embeddings_failed");
  assert.match(failed.message, /API key was rejected/);
  assert.equal(failed.retryable, true);

  const ready = getSemanticAvailability(
    fakeSummary({
      status: {
        ...emptyEmbeddingStatus(true),
        totalCount: 2,
        readyCount: 2,
      },
    }),
  );
  assert.equal(ready.code, "ready");
  assert.equal(ready.available, true);
  assert.equal(ready.canProcess, false);

  assert.equal(describeFailureCode("timeout"), "the provider timed out");
  assert.equal(describeFailureCode("something_unexpected"), "an unexpected error occurred");
  assert.equal(describeFailureCode(null), "an unexpected error occurred");
});

test("embedding status parsing sanitizes aggregate rows and missing-storage errors", () => {
  const empty = emptyEmbeddingStatus(false);
  assert.equal(empty.storageReady, false);
  assert.equal(empty.totalCount, 0);
  assert.equal(empty.lastFailureCode, null);

  const parsed = parseEmbeddingStatusRows(
    [
      {
        total_count: "5",
        ready_count: 4,
        pending_count: -2,
        failed_count: 1,
        queued_jobs: 1,
        running_jobs: "0",
        failed_jobs: 1,
        last_failure_code: "rate_limited",
      },
    ],
    true,
  );
  assert.deepEqual(parsed, {
    storageReady: true,
    totalCount: 5,
    readyCount: 4,
    pendingCount: 0,
    failedCount: 1,
    queuedJobs: 1,
    runningJobs: 0,
    failedJobs: 1,
    lastFailureCode: "rate_limited",
  });

  const malformed = parseEmbeddingStatusRows(
    [{ total_count: "abc", last_failure_code: "x".repeat(100) }],
    true,
  );
  assert.equal(malformed.totalCount, 0);
  assert.equal(malformed.lastFailureCode, null);
  assert.equal(parseEmbeddingStatusRows(null, true).totalCount, 0);

  assert.equal(isMissingEmbeddingStorageError({ code: "PGRST202" }), true);
  assert.equal(isMissingEmbeddingStorageError({ code: "42P01" }), true);
  assert.equal(
    isMissingEmbeddingStorageError({
      message: "Could not find the function public.search_resources_keyword",
    }),
    true,
  );
  assert.equal(
    isMissingEmbeddingStorageError({ code: "42501", message: "permission denied" }),
    false,
  );
  assert.equal(isMissingEmbeddingStorageError(null), false);
});

test("query embedding cache is bounded, expires entries and refreshes recency", () => {
  let now = 1_000;
  const cache = new QueryEmbeddingCache({ maxEntries: 2, ttlMs: 1_000, now: () => now });
  cache.set("a", "[1]");
  cache.set("b", "[2]");
  assert.equal(cache.get("a"), "[1]");
  cache.set("c", "[3]"); // evicts least recently used "b"
  assert.equal(cache.size, 2);
  assert.equal(cache.get("b"), null);
  assert.equal(cache.get("a"), "[1]");
  assert.equal(cache.get("c"), "[3]");
  now += 1_001;
  assert.equal(cache.get("a"), null);
  assert.equal(cache.size, 1);
  assert.equal(cache.get("c"), null);
  assert.equal(cache.size, 0);
  cache.set("d", "[4]");
  cache.clear();
  assert.equal(cache.size, 0);
});

test("vector formatting rejects wrong dimensions and non-finite values", () => {
  const values = Array.from({ length: 768 }, (_, index) => index / 768);
  const formatted = formatEmbeddingVector(values);
  assert.ok(formatted.startsWith("[") && formatted.endsWith("]"));
  assert.equal(formatted.split(",").length, 768);

  assert.throws(() => formatEmbeddingVector([0.1, 0.2]));
  assert.throws(() => formatEmbeddingVector([...values.slice(1), Number.NaN]));
  assert.throws(() => formatEmbeddingVector([...values.slice(1), Number.POSITIVE_INFINITY]));
  assert.throws(() => formatEmbeddingVector("not-an-array"));

  assert.equal(isValidVectorLiteral("[0.1,0.2]"), true);
  assert.equal(isValidVectorLiteral("0.1,0.2"), false);
  assert.equal(isValidVectorLiteral("[]"), false);
  assert.equal(isValidVectorLiteral("x".repeat(100_001)), false);
  assert.equal(isValidVectorLiteral(null), false);
});

// ---------------------------------------------------------------------------
// Gemini embedding adapter (mocked SDK)
// ---------------------------------------------------------------------------

test("Gemini embedding adapter uses verified model, task types and output dimensionality", async () => {
  const calls = [];
  const adapter = createGeminiEmbeddingAdapter({
    clientFactory: (apiKey) => {
      calls.push({ apiKey });
      return {
        models: {
          embedContent: async (params) => {
            calls.push({ params });
            return {
              embeddings: [
                { values: Array.from({ length: 768 }, (_, index) => (index - 384) / 1000) },
              ],
            };
          },
        },
      };
    },
  });

  assert.equal(adapter.providerId, "google_gemini");
  assert.equal(adapter.modelId, "gemini-embedding-001");
  assert.equal(adapter.dimensions, 768);

  const doc = await adapter.embedDocument({ apiKey: "key-one", text: "  Resource title  " });
  assert.equal(doc.providerId, "google_gemini");
  assert.equal(doc.modelId, "gemini-embedding-001");
  assert.equal(doc.dimensions, 768);
  assert.equal(doc.values.length, 768);

  const query = await adapter.embedQuery({ apiKey: "key-two", text: "find this" });
  assert.equal(query.values.length, 768);

  const keyCalls = calls.filter((call) => "apiKey" in call);
  assert.deepEqual(keyCalls, [{ apiKey: "key-one" }, { apiKey: "key-two" }]);
  const paramCalls = calls.filter((call) => "params" in call);
  assert.equal(paramCalls.length, 2);
  assert.deepEqual(paramCalls[0].params, {
    model: "gemini-embedding-001",
    contents: "Resource title",
    config: { taskType: "RETRIEVAL_DOCUMENT", outputDimensionality: 768 },
  });
  assert.deepEqual(paramCalls[1].params, {
    model: "gemini-embedding-001",
    contents: "find this",
    config: { taskType: "RETRIEVAL_QUERY", outputDimensionality: 768 },
  });
});

test("Gemini embedding adapter normalizes malformed and provider errors safely", async () => {
  const emptyAdapter = createGeminiEmbeddingAdapter({
    clientFactory: () => {
      throw new Error("should not be called");
    },
  });
  await assert.rejects(
    emptyAdapter.embedDocument({ apiKey: TEST_KEY, text: "   " }),
    (error) => error instanceof AIError && error.code === "invalid_request",
  );

  const wrongSize = createGeminiEmbeddingAdapter({
    clientFactory: () => ({
      models: {
        embedContent: async () => ({ embeddings: [{ values: [0.1, 0.2] }] }),
      },
    }),
  });
  await assert.rejects(
    wrongSize.embedQuery({ apiKey: TEST_KEY, text: "query" }),
    (error) => error instanceof AIError && error.code === "malformed_response",
  );

  const nonFinite = createGeminiEmbeddingAdapter({
    clientFactory: () => ({
      models: {
        embedContent: async () => ({
          embeddings: [
            {
              values: Array.from({ length: 768 }, (_, index) => (index === 5 ? Number.NaN : 0.1)),
            },
          ],
        }),
      },
    }),
  });
  await assert.rejects(
    nonFinite.embedQuery({ apiKey: TEST_KEY, text: "query" }),
    (error) => error instanceof AIError && error.code === "malformed_response",
  );

  const rejected = createGeminiEmbeddingAdapter({
    clientFactory: () => ({
      models: {
        embedContent: async () => {
          throw Object.assign(new Error("API key not valid"), { status: 401 });
        },
      },
    }),
  });
  await assert.rejects(
    rejected.embedQuery({ apiKey: TEST_KEY, text: "query" }),
    (error) => error instanceof AIError && error.code === "invalid_api_key",
  );

  const timedOut = createGeminiEmbeddingAdapter({
    clientFactory: () => ({
      models: {
        embedContent: async () => {
          throw new Error("request timed out");
        },
      },
    }),
  });
  await assert.rejects(
    timedOut.embedQuery({ apiKey: TEST_KEY, text: "query" }),
    (error) => error instanceof AIError && error.code === "timeout",
  );
});

// ---------------------------------------------------------------------------
// Durable embedding worker core
// ---------------------------------------------------------------------------

function makeJob(overrides = {}) {
  return {
    job_id: UUID_A,
    user_id: TEST_USER,
    resource_id: UUID_B,
    provider: "google_gemini",
    model: "gemini-embedding-001",
    embedding_version: 1,
    dimensions: 768,
    content_hash: "a".repeat(64),
    content_text: "Title: Stored metadata only",
    attempt: 1,
    max_attempts: 3,
    lock_token: UUID_A,
    ...overrides,
  };
}

function makeWorkerHarness(jobs, options = {}) {
  const calls = {
    claim: [],
    complete: [],
    fail: [],
    credential: [],
    adapterProvider: [],
    embed: [],
  };
  const client = {
    claimJobs: async (input) => {
      calls.claim.push(input);
      if (options.claimError) throw options.claimError;
      return jobs;
    },
    completeJob: async (jobId, lockToken, embedding) => {
      calls.complete.push({ jobId, lockToken, embedding });
      if (options.completeError) throw options.completeError;
      return options.completeOutcome ?? "completed";
    },
    failJob: async (jobId, lockToken, code) => {
      calls.fail.push({ jobId, lockToken, code });
      return options.failOutcome ?? "failed";
    },
  };
  const adapter = {
    providerId: "google_gemini",
    modelId: "gemini-embedding-001",
    dimensions: 768,
    embedDocument: async ({ apiKey, text }) => {
      calls.embed.push({ apiKey, text });
      if (options.embedError) throw options.embedError;
      return (
        options.embedResult ?? {
          providerId: "google_gemini",
          modelId: "gemini-embedding-001",
          dimensions: 768,
          values: Array.from({ length: 768 }, () => 0.01),
        }
      );
    },
    embedQuery: async () => {
      throw new Error("worker must not embed queries");
    },
    embedText: async () => {
      throw new Error("worker must not use generic embedText");
    },
  };
  return {
    calls,
    deps: {
      jobs: client,
      getAdapter: (provider) => {
        calls.adapterProvider.push(provider);
        if (provider !== adapter.providerId) {
          throw new Error("no adapter for provider");
        }
        return adapter;
      },
      loadCredential: async (userId, provider) => {
        calls.credential.push({ userId, provider });
        if (options.credentialError) throw options.credentialError;
        return TEST_KEY;
      },
      workerId: "test-worker",
    },
  };
}

test("embedding worker completes a locked job with a validated vector", async () => {
  const { deps, calls } = makeWorkerHarness([makeJob()]);
  const summary = await processEmbeddingJobs(deps, {
    userId: TEST_USER,
    limit: 50,
    provider: "google_gemini",
  });

  assert.deepEqual(summary, {
    claimed: 1,
    completed: 1,
    requeued: 0,
    retrying: 0,
    failed: 0,
    ignored: 0,
    errors: 0,
  });
  assert.equal(calls.claim.length, 1);
  assert.equal(calls.claim[0].workerId, "test-worker");
  assert.equal(calls.claim[0].userId, TEST_USER);
  assert.equal(calls.claim[0].provider, "google_gemini");
  assert.equal(calls.claim[0].limit, 10, "worker limit is clamped to 10");
  assert.deepEqual(calls.credential, [{ userId: TEST_USER, provider: "google_gemini" }]);
  assert.deepEqual(calls.adapterProvider, ["google_gemini"]);
  assert.equal(calls.embed.length, 1);
  assert.equal(calls.embed[0].apiKey, TEST_KEY);
  assert.equal(calls.embed[0].text, "Title: Stored metadata only");
  assert.equal(calls.complete.length, 1);
  assert.equal(calls.complete[0].jobId, UUID_A);
  assert.equal(calls.complete[0].lockToken, UUID_A);
  assert.ok(calls.complete[0].embedding.startsWith("["));
  assert.equal(calls.fail.length, 0);
});

test("embedding worker records safe failure codes and never aborts the batch", async () => {
  const jobs = [
    makeJob({ job_id: "10000000-0000-4000-8000-000000000001", model: "other-model" }),
    makeJob({ job_id: "10000000-0000-4000-8000-000000000002", content_text: "   " }),
    makeJob({ job_id: "10000000-0000-4000-8000-000000000003", user_id: UUID_A }),
    makeJob({ job_id: "10000000-0000-4000-8000-000000000004", user_id: UUID_B }),
  ];
  const { deps, calls } = makeWorkerHarness(jobs, {
    credentialError: new AIError("credential_decryption_failed"),
  });
  const summary = await processEmbeddingJobs(deps);
  assert.equal(summary.claimed, 4);
  assert.equal(summary.completed, 0);
  assert.equal(summary.failed, 4);
  assert.deepEqual(
    calls.fail.map((item) => item.code),
    [
      "unsupported_model",
      "invalid_request",
      "credential_decryption_failed",
      "credential_decryption_failed",
    ],
  );
  assert.equal(calls.embed.length, 0);
  assert.equal(calls.claim[0].userId, null);
});

test("embedding worker maps provider failures, malformed vectors and completion errors", async () => {
  const rateLimited = makeWorkerHarness([makeJob()], {
    embedError: new AIError("rate_limited"),
  });
  const rateSummary = await processEmbeddingJobs(rateLimited.deps);
  assert.equal(rateSummary.failed, 1);
  assert.equal(rateLimited.calls.fail[0].code, "rate_limited");

  const malformed = makeWorkerHarness([makeJob()], {
    embedResult: {
      providerId: "google_gemini",
      modelId: "gemini-embedding-001",
      dimensions: 768,
      values: [0.1, 0.2],
    },
  });
  const malformedSummary = await processEmbeddingJobs(malformed.deps);
  assert.equal(malformedSummary.failed, 1);
  assert.equal(malformed.calls.fail[0].code, "malformed_response");

  const transient = makeWorkerHarness([makeJob()], {
    completeError: new Error("network"),
  });
  const transientSummary = await processEmbeddingJobs(transient.deps);
  assert.equal(transientSummary.claimed, 1);
  assert.equal(transientSummary.completed, 0);
  assert.equal(transientSummary.errors, 1);

  const requeued = makeWorkerHarness([makeJob()], { completeOutcome: "requeued" });
  const requeuedSummary = await processEmbeddingJobs(requeued.deps);
  assert.equal(requeuedSummary.requeued, 1);

  const unknown = makeWorkerHarness([makeJob()], {
    embedError: new Error("raw secret-bearing provider error"),
  });
  const unknownSummary = await processEmbeddingJobs(unknown.deps);
  assert.equal(unknownSummary.failed, 1);
  assert.equal(unknown.calls.fail[0].code, "unknown_error");
  assert.equal(JSON.stringify(unknown.calls.fail).includes("secret-bearing"), false);
});

// ---------------------------------------------------------------------------
// Search orchestration (keyword, semantic, hybrid, degradation)
// ---------------------------------------------------------------------------

test("keyword search calls the keyword RPC, preserves ranking order and maps filters", async () => {
  const { deps, calls } = makeSearchDeps();
  const response = await runSearch(
    {
      query: "  react hooks  ",
      mode: "keyword",
      filters: fakeFilters({
        type: "video",
        collectionId: UUID_A,
        tagId: UUID_B,
        favoritesOnly: true,
        status: "learning",
        sort: "newest",
        savedFrom: "2026-01-01",
        savedTo: "2026-01-31",
      }),
      offset: 24,
      limit: 24,
    },
    deps,
  );

  assert.equal(calls.keyword.length, 1);
  assert.equal(calls.semantic.length, 0);
  assert.equal(calls.hybrid.length, 0);
  assert.equal(calls.queryEmbedding.length, 0);
  assert.equal(calls.settings, 0);

  assert.deepEqual(calls.keyword[0], {
    query: "react hooks",
    type: "video",
    collectionId: UUID_A,
    tagId: UUID_B,
    favoritesOnly: true,
    status: "learning",
    savedFrom: "2026-01-01T00:00:00.000Z",
    savedTo: "2026-02-01T00:00:00.000Z",
    sort: "newest",
    limit: 24,
    offset: 24,
  });
  assert.deepEqual(calls.hydrate[0], [UUID_A, UUID_B]);
  assert.deepEqual(
    response.resources.map((resource) => resource.id),
    [UUID_A, UUID_B],
  );
  assert.equal(response.total, 26);
  assert.equal(response.mode, "keyword");
  assert.equal(response.appliedMode, "keyword");
  assert.equal(response.semanticApplied, false);
  assert.equal(response.notice, null);
});

test("semantic search uses the user query embedding and reports partial coverage", async () => {
  const { deps, calls } = makeSearchDeps({
    loadEmbeddingSettings: async () =>
      fakeSummary({
        status: {
          ...emptyEmbeddingStatus(true),
          totalCount: 3,
          readyCount: 1,
          pendingCount: 2,
        },
      }),
  });
  const response = await runSearch(
    { query: "how to focus", mode: "semantic", filters: fakeFilters() },
    deps,
  );

  assert.deepEqual(calls.queryEmbedding, ["how to focus"]);
  assert.equal(calls.semantic.length, 1);
  assert.equal(calls.semantic[0].queryEmbedding, "[0.1,0.2]");
  assert.equal(calls.semantic[0].provider, "google_gemini");
  assert.equal(calls.semantic[0].model, "gemini-embedding-001");
  assert.equal(calls.semantic[0].embeddingVersion, 1);
  assert.equal(calls.semantic[0].type, null);
  assert.equal(calls.semantic[0].collectionId, null);
  assert.equal(calls.semantic[0].tagId, null);
  assert.equal(calls.semantic[0].savedFrom, null);
  assert.equal(calls.semantic[0].savedTo, null);
  assert.equal(calls.keyword.length, 0);
  assert.equal(response.appliedMode, "semantic");
  assert.equal(response.semanticApplied, true);
  assert.equal(response.notice?.code, "partial_embeddings");
  assert.match(response.notice.message, /1 of 3/);
});

test("hybrid search calls the hybrid RPC with RRF-ranked rows and deduplicates ids", async () => {
  const { deps, calls } = makeSearchDeps({
    hybrid: async (args) => {
      calls.hybrid.push(args);
      return [
        { resource_id: UUID_B, score: 0.03, total_count: 2 },
        { resource_id: UUID_B, score: 0.02, total_count: 2 },
        { resource_id: UUID_A, score: 0.01, total_count: 2 },
      ];
    },
  });
  const response = await runSearch(
    { query: "deep work", mode: "hybrid", filters: fakeFilters() },
    deps,
  );

  assert.equal(calls.hybrid.length, 1);
  assert.equal(calls.hybrid[0].query, "deep work");
  assert.equal(calls.hybrid[0].queryEmbedding, "[0.1,0.2]");
  assert.equal(calls.keyword.length, 0);
  assert.equal(calls.semantic.length, 0);
  assert.deepEqual(calls.hydrate[0], [UUID_B, UUID_A]);
  assert.deepEqual(
    response.resources.map((resource) => resource.id),
    [UUID_B, UUID_A],
  );
  assert.equal(response.total, 2);
  assert.equal(response.appliedMode, "hybrid");
  assert.equal(response.semanticApplied, true);
  assert.equal(response.notice, null);
});

test("semantic and hybrid fall back to keyword search when embeddings are unavailable", async () => {
  for (const mode of ["semantic", "hybrid"]) {
    const { deps, calls } = makeSearchDeps({
      loadEmbeddingSettings: async () => fakeSummary({ credentialConfigured: false }),
    });
    const response = await runSearch({ query: "react", mode, filters: fakeFilters() }, deps);
    assert.equal(calls.queryEmbedding.length, 0, `${mode} must not request an embedding`);
    assert.equal(calls.semantic.length, 0);
    assert.equal(calls.hybrid.length, 0);
    assert.equal(calls.keyword.length, 1);
    assert.equal(response.appliedMode, "keyword");
    assert.equal(response.semanticApplied, false);
    assert.equal(response.notice?.code, "credential_missing");
  }
});

test("query embedding failures degrade to keyword search with a safe notice", async () => {
  const { deps, calls } = makeSearchDeps({
    getQueryEmbedding: async () => {
      throw new AIError("invalid_api_key", {
        message: "The provider rejected this API key. Check the key and try again.",
      });
    },
  });
  const response = await runSearch(
    { query: "react", mode: "hybrid", filters: fakeFilters() },
    deps,
  );
  assert.equal(calls.keyword.length, 1);
  assert.equal(calls.hybrid.length, 0);
  assert.equal(response.appliedMode, "keyword");
  assert.equal(response.semanticApplied, false);
  assert.equal(response.notice?.code, "invalid_api_key");
  assert.match(response.notice.message, /Showing keyword results instead/);
  assert.equal(response.notice.message.includes("secret"), false);
});

test("missing Phase 5 database objects fall back to the legacy keyword query", async () => {
  const storageError = { code: "PGRST202", message: "Could not find the function" };
  for (const mode of ["keyword", "semantic", "hybrid"]) {
    const { deps, calls } = makeSearchDeps({
      keyword: async () => {
        throw storageError;
      },
      semantic: async () => {
        throw storageError;
      },
      hybrid: async () => {
        throw storageError;
      },
    });
    const response = await runSearch({ query: "react", mode, filters: fakeFilters() }, deps);
    assert.equal(calls.fallback.length, 1);
    assert.equal(response.appliedMode, "keyword");
    assert.equal(response.notice?.code, "storage_not_ready");
    assert.equal(response.resources.length, 1);
  }
});

test("empty query, malformed RPC rows and unknown errors are handled safely", async () => {
  const { deps, calls } = makeSearchDeps();
  const empty = await runSearch({ query: "   ", mode: "hybrid", filters: fakeFilters() }, deps);
  assert.equal(empty.resources.length, 0);
  assert.equal(empty.total, 0);
  assert.equal(calls.keyword.length + calls.semantic.length + calls.hybrid.length, 0);

  assert.deepEqual(parseSearchRpcRows(null), { rows: [], total: 0 });
  assert.deepEqual(parseSearchRpcRows("not-an-array"), { rows: [], total: 0 });
  assert.deepEqual(
    parseSearchRpcRows([
      null,
      { resource_id: "", score: 1, total_count: 1 },
      { resource_id: UUID_A, score: "bad", total_count: "2" },
      { resource_id: UUID_A, score: 0.5, total_count: 2 },
      { resource_id: UUID_B, score: Number.NaN, total_count: 2 },
    ]),
    {
      rows: [
        { resourceId: UUID_A, score: 0 },
        { resourceId: UUID_B, score: 0 },
      ],
      total: 2,
    },
  );

  const failing = makeSearchDeps({
    keyword: async () => {
      throw new Error("raw database error with private detail");
    },
  });
  await assert.rejects(
    runSearch({ query: "x", mode: "keyword", filters: fakeFilters() }, failing.deps),
    /raw database error/,
  );
});

// ---------------------------------------------------------------------------
// Migration and security invariants
// ---------------------------------------------------------------------------

test("Phase 5 migration is ordered after Phase 4 and contains the verified embedding contract", () => {
  const files = readdirSync(MIGRATIONS_ROOT)
    .filter((name) => name.endsWith(".sql"))
    .sort();
  assert.ok(files.includes(PHASE5_MIGRATION));
  assert.ok(files.includes(PHASE6_MIGRATION));
  assert.ok(files.includes(PHASE7_MIGRATION));
  assert.ok(files.includes(PHASE8_MIGRATION));
  assert.ok(
    files.indexOf(PHASE5_MIGRATION) < files.indexOf(PHASE6_MIGRATION),
    "Phase 6 runs after Phase 5",
  );
  assert.ok(
    files.indexOf(PHASE6_MIGRATION) < files.indexOf(PHASE7_MIGRATION),
    "Phase 7 runs after Phase 6",
  );
  assert.ok(
    files.indexOf(PHASE7_MIGRATION) < files.indexOf(PHASE8_MIGRATION),
    "Phase 8 runs after Phase 7",
  );
  assert.ok(
    files.indexOf(PHASE8_MIGRATION) < files.indexOf(CORRECTIVE_MIGRATION),
    "corrective migration runs after Phase 8",
  );
  assert.ok(files.includes(PHASE9_MIGRATION));
  assert.ok(
    files.indexOf(CORRECTIVE_MIGRATION) < files.indexOf(PHASE9_MIGRATION),
    "Phase 9 runs after the corrective migration",
  );
  assert.ok(files.includes(PHASE9_DUPLICATE_HARDENING_MIGRATION));
  assert.ok(
    files.indexOf(PHASE9_MIGRATION) < files.indexOf(PHASE9_DUPLICATE_HARDENING_MIGRATION),
    "duplicate-resource hardening runs after Phase 9",
  );
  assert.ok(files.includes(PHASE11_MIGRATION));
  assert.ok(
    files.indexOf(PHASE9_DUPLICATE_HARDENING_MIGRATION) < files.indexOf(PHASE11_MIGRATION),
    "Phase 11 runs after the duplicate-resource hardening migration",
  );
  assert.ok(files.includes("20261223100000_performance_thumbnails.sql"));
  assert.ok(
    files.indexOf(PHASE11_MIGRATION) < files.indexOf("20261223100000_performance_thumbnails.sql"),
    "performance/thumbnail migration runs after Phase 11",
  );
  assert.ok(files.includes("20261222010000_phase4_ai_credentials.sql"));

  const sql = readFileSync(join(MIGRATIONS_ROOT, PHASE5_MIGRATION), "utf8");
  assert.match(sql, /create extension if not exists vector with schema extensions;/);
  assert.match(sql, /embedding extensions\.vector\(768\)/);
  assert.match(sql, /using hnsw \(embedding extensions\.vector_cosine_ops\)/);
  assert.match(sql, /operator\(extensions\.<=>\)/);
  assert.match(sql, /unique \(resource_id, provider, model, embedding_version\)/);
  assert.match(sql, /status in \('pending', 'ready', 'failed'\)/);
  assert.match(sql, /status in \('queued', 'processing', 'completed', 'failed'\)/);
  assert.match(sql, /resource_search_index_search_vector_gin_idx/);
  assert.match(sql, /using gin \(search_vector\)/);
  assert.match(sql, /foreign key \(resource_id, user_id\)/);
  assert.match(sql, /on delete cascade/);
});

test("Phase 5 migration locks tables, derives identity and keeps privileges least-privilege", () => {
  const sql = readFileSync(join(MIGRATIONS_ROOT, PHASE5_MIGRATION), "utf8");
  for (const table of ["resource_search_index", "resource_embeddings", "embedding_jobs"]) {
    assert.match(sql, new RegExp(`alter table public\\.${table} enable row level security;`));
    assert.match(
      sql,
      new RegExp(
        `revoke all on table public\\.${table} from public, anon, authenticated, service_role;`,
      ),
    );
  }
  assert.equal(/create policy/i.test(sql), false, "no API policies are created on private tables");

  const securityDefinerCount = (sql.match(/security definer/g) ?? []).length;
  const fixedPathCount = (sql.match(/set search_path = ''/g) ?? []).length;
  assert.ok(securityDefinerCount >= 15);
  assert.ok(fixedPathCount >= securityDefinerCount);
  assert.ok((sql.match(/auth\.uid\(\)/g) ?? []).length >= 5);
  assert.equal(/v_user_id uuid :=/.test(sql), true);
  assert.equal(/from\s+["']?\$?\d|using\s*\(\s*user_id\s*=\s*p_/i.test(sql), false);

  // Worker RPCs are service-role only.
  for (const fn of [
    "enqueue_embedding_jobs_for_model",
    "claim_embedding_jobs",
    "complete_embedding_job",
    "fail_embedding_job",
  ]) {
    assert.match(
      sql,
      new RegExp(`grant execute on function public\\.${fn}\\([^)]*\\) to service_role;`),
    );
    assert.match(
      sql,
      new RegExp(
        `revoke all on function public\\.${fn}\\([^)]*\\) from public, anon, authenticated, service_role;`,
      ),
    );
  }

  // Search/status RPCs are authenticated only and return no vectors.
  for (const fn of [
    "search_resources_keyword",
    "search_resources_semantic",
    "search_resources_hybrid",
    "get_my_embedding_status",
    "retry_failed_embedding_jobs_for_me",
  ]) {
    assert.match(
      sql,
      new RegExp(`grant execute on function public\\.${fn}\\([^)]*\\) to authenticated;`),
    );
    assert.match(
      sql,
      new RegExp(
        `revoke all on function public\\.${fn}\\([^)]*\\) from public, anon, authenticated, service_role;`,
      ),
    );
  }
  assert.equal(/grant execute[^;]+to anon/.test(sql), false);
  assert.equal(/grant execute[^;]+to public/.test(sql), false);

  // Search return types expose only resource ids, scores and counts.
  for (const match of sql.matchAll(/returns table \(([^)]*)\)/g)) {
    const columns = match[1].toLowerCase();
    if (columns.includes("total_count")) {
      assert.equal(columns.includes("embedding"), false);
      assert.equal(columns.includes("content_text"), false);
    }
  }
});

test("Phase 5 migration implements durable jobs, stale-lock recovery and RRF hybrid ranking", () => {
  const sql = readFileSync(join(MIGRATIONS_ROOT, PHASE5_MIGRATION), "utf8");
  assert.match(sql, /for update skip locked/);
  assert.match(sql, /lock_expires_at/);
  assert.match(sql, /'stale_lock'/);
  assert.match(sql, /attempts <= max_attempts/);
  assert.match(sql, /v_non_retryable constant text\[\]/);
  assert.match(sql, /available_at = now\(\) \+ make_interval/);
  assert.match(sql, /content_hash/);
  assert.match(sql, /full outer join semantic_matches/);
  assert.match(sql, /1\.0 \/ \(60 \+ k\.keyword_position\)/);
  assert.match(sql, /v_candidate_limit constant integer := 100/);
  assert.match(sql, /auth\.uid\(\)/);
  assert.match(sql, /private\.build_search_tsquery/);
  assert.match(sql, /to_tsquery\('simple'::regconfig/);
  assert.match(sql, /ts_rank_cd/);
  assert.match(sql, /setweight\(/);
  assert.match(sql, /left\(p_query, 200\)/);
});

test("Phase 5 migration is re-runnable and avoids duplicate constraint, index and trigger names", () => {
  const sql = readFileSync(join(MIGRATIONS_ROOT, PHASE5_MIGRATION), "utf8");

  // Regression: an inline `attempts >= 0` CHECK was auto-named
  // embedding_jobs_attempts_check by PostgreSQL, colliding with the explicit
  // cross-column `attempts <= max_attempts` constraint in the same CREATE TABLE.
  assert.equal(/attempts smallint not null default 0 check/.test(sql), false);
  assert.match(
    sql,
    /attempts smallint not null default 0\s+constraint embedding_jobs_attempts_nonnegative_check check \(attempts >= 0\)/,
  );
  assert.match(
    sql,
    /max_attempts smallint not null default 3\s+constraint embedding_jobs_max_attempts_range_check check \(max_attempts between 1 and 10\)/,
  );
  assert.equal(
    (sql.match(/^ {2}constraint embedding_jobs_attempts_check check/gm) ?? []).length,
    1,
  );
  assert.equal((sql.match(/add constraint embedding_jobs_attempts_check check/g) ?? []).length, 1);
  assert.match(sql, /pg_get_constraintdef/);
  assert.match(sql, /has an unexpected definition/);

  // Re-running after a partial apply must not fail on already-created objects.
  for (const table of ["resource_search_index", "resource_embeddings", "embedding_jobs"]) {
    assert.match(sql, new RegExp(`create table if not exists public\\.${table} \\(`));
  }
  assert.equal(/create (unique )?index (?!if not exists)/.test(sql), false);
  assert.equal(
    (sql.match(/create trigger /g) ?? []).length,
    (sql.match(/drop trigger if exists /g) ?? []).length,
    "every trigger is dropped-if-exists before creation",
  );
  assert.match(sql, /create extension if not exists vector with schema extensions;/);
  assert.match(sql, /create or replace function /);
});

test("Phase 5 attempts guard normalizes the actual constraint expression without fragile regexes", () => {
  const sql = readFileSync(join(MIGRATIONS_ROOT, PHASE5_MIGRATION), "utf8");

  assert.match(
    sql,
    /create or replace function private\.is_attempts_limit_constraint\(p_definition text\)/,
  );
  assert.match(sql, /return v_norm in \('attempts<=max_attempts', 'max_attempts>=attempts'\)/);
  assert.match(sql, /elsif not private\.is_attempts_limit_constraint\(v_def\) then/);
  assert.match(sql, /if v_def is null then/);
  assert.match(
    sql,
    /add constraint embedding_jobs_attempts_check check \(attempts <= max_attempts\)/,
  );

  // The old guard stripped underscores with [^a-z0-9<>=], turning
  // max_attempts into maxattempts and rejecting the valid definition.
  assert.equal(/\[\^a-z0-9<>=]/.test(sql), false);
  assert.match(sql, /translate\(v_norm, E' \\t\\r\\n\(\)"', ''\)/);
  assert.match(sql, /replace\(v_norm, 'notvalid', ''\)/);
  assert.match(sql, /replace\(v_norm, 'noinherit', ''\)/);

  // Never drop or silently replace an existing constraint.
  assert.equal(/drop constraint embedding_jobs_attempts_check/i.test(sql), false);
});

test("server-only search and embedding modules stay off the client bundle", () => {
  for (const file of [
    ["features", "search", "queries.ts"],
    ["features", "search", "actions.ts"],
    ["lib", "embeddings", "embedding-service.ts"],
    ["lib", "embeddings", "embedding-worker.ts"],
    ["lib", "embeddings", "embedding-job-client.ts"],
  ]) {
    const source = readSource(...file);
    assert.match(source, /^import "server-only";|^"use server";/m, file.join("/"));
  }

  const view = readSource("features", "search", "search-view.tsx");
  assert.equal(view.includes("@/lib/supabase"), false);
  assert.equal(view.includes("embedding-service"), false);
  assert.equal(view.includes("embedding-worker"), false);
  assert.equal(view.includes("embedding-job-client"), false);
  assert.equal(view.includes("SUPABASE_SECRET_KEY"), false);
  assert.equal(view.includes("AI_CREDENTIALS_ENCRYPTION_KEY"), false);

  const queries = readSource("features", "search", "queries.ts");
  assert.match(queries, /supabase\.auth\.getClaims\(\)/);
  assert.equal(queries.includes("createAdminClient"), false);
  assert.equal(queries.includes("userId: string"), false);

  const actions = readSource("features", "search", "actions.ts");
  assert.match(actions, /^"use server";/m);
  assert.match(actions, /searchInputSchema\.safeParse/);
  assert.match(actions, /supabase\.auth\.getClaims\(\)/);
  assert.equal(actions.includes("createAdminClient"), false);

  const service = readSource("lib", "embeddings", "embedding-service.ts");
  // Phase 6: the embedding credential always follows the active provider.
  assert.match(service, /loadDecryptedCredentialForUser\(userId, config\.provider\)/);
  assert.equal(/"google_gemini"\)/.test(service), false);
  assert.equal(service.includes("SUPABASE_SECRET_KEY"), false);
  assert.equal(service.includes("console."), false);

  // No BYOK keys are required as server environment variables.
  const envExample = readFileSync(join(REPO_ROOT, ".env.example"), "utf8");
  assert.equal(/NEXT_PUBLIC_.*GEMINI|GEMINI_API_KEY|NVIDIA_API_KEY/.test(envExample), false);
});

test("search page and settings are wired to Phase 5 without changing Phase 4 generation controls", () => {
  const searchPage = readSource("app", "(app)", "search", "page.tsx");
  assert.match(searchPage, /parseSearchUrlParams/);
  assert.match(searchPage, /searchResourcesForUser/);
  assert.match(searchPage, /deferEmbeddingSummary/);
  assert.match(searchPage, /SEARCH_MODE_COOKIE/);
  const searchStatusRoute = readSource("app", "api", "search", "status", "route.ts");
  assert.match(searchStatusRoute, /loadEmbeddingSettingsSummary/);

  const settingsPage = readSource("app", "(app)", "settings", "page.tsx");
  assert.match(settingsPage, /loadEmbeddingSettingsSummary/);
  assert.match(settingsPage, /initialEmbeddingSummary/);

  const settingsView = readSource("features", "settings", "settings-view.tsx");
  assert.match(settingsView, /EmbeddingStatusCard/);
  assert.match(settingsView, /AiProvidersPanel/);

  const actions = readSource("features", "settings", "ai-actions.ts");
  assert.match(actions, /refreshEmbeddingsAfterCredentialSave/);
  assert.match(actions, /after\(/);
  assert.equal(/setPreferredModelForProvider\([^)]*gemini-embedding/.test(actions), false);

  // Library mutations trigger best-effort processing after the response.
  const libraryActions = readSource("features", "library", "actions.ts");
  assert.match(libraryActions, /scheduleEmbeddingProcessing/);
  assert.ok((libraryActions.match(/scheduleEmbeddingProcessing\(userId\)/g) ?? []).length >= 3);
});

// Keep the rate limiter import used for deterministic test isolation when
// other test files share the process.
test("phase 5 unit tests reset rate limiter state", () => {
  resetRateLimiter();
  assert.equal(typeof resetRateLimiter, "function");
});
