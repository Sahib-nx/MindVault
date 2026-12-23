// MindVault Phase 11 — intelligent rediscovery and personalized recommendations tests
// ---------------------------------------------------------------------------
// Runs with `npm test` without network, database, AI credentials or providers.
// Ranking, explanation, dedupe, pagination, fallback and migration invariants
// are exercised with pure functions and injected fakes.

import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  appendUniqueRediscoveryItems,
  asRediscoverReason,
  buildRecommendationExplanation,
  buildRediscoveryFeed,
  isRediscoverReason,
  isRediscoverSection,
  rankRecommendations,
  REDISCOVERY_DEDUPE_ORDER,
  REDISCOVERY_DISPLAY_ORDER,
  REDISCOVERY_SECTIONS,
  scoreRecommendation,
} from "../src/features/rediscover/ranking.ts";
import {
  describeRecommendationExplanation,
  RECOMMENDATION_REASON_LABELS,
  REDISCOVER_REASON_BADGE_LABELS,
  REDISCOVER_REASON_LABELS,
  REDISCOVER_SECTION_META,
} from "../src/features/rediscover/labels.ts";
import {
  loadMoreRediscoveryInputSchema,
  loadRelatedResourcesInputSchema,
  rediscoveryResourceInputSchema,
} from "../src/features/rediscover/schemas.ts";
import {
  buildPersonalizedRecommendations,
  buildRelatedRecommendations,
  loadEmbeddingContextSafely,
} from "../src/features/recommendations/recommendation-core.ts";
import {
  buildMoreRediscoveryFromDeps,
  buildRediscoveryFeedFromDeps,
  clampRediscoveryLimit,
  parseRediscoverRows,
  REDISCOVERY_DEFAULT_LIMITS,
} from "../src/features/rediscover/rediscovery-core.ts";
import { isTimeoutError, withTimeout } from "../src/lib/client-request.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(HERE, "..");
const MIGRATIONS_ROOT = join(REPO_ROOT, "supabase", "migrations");
const PHASE11_MIGRATION = "20261223000000_phase11_intelligent_rediscovery.sql";

function readSource(...parts) {
  return readFileSync(join(REPO_ROOT, ...parts), "utf8");
}

function migrationText() {
  return readSource("supabase", "migrations", PHASE11_MIGRATION);
}

function makeResource(overrides = {}) {
  const collectionIds = overrides.collectionIds ?? [];
  return {
    id: overrides.id ?? "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    title: overrides.title ?? "Resource",
    description: "",
    url: "https://example.com/resource",
    platform: "website",
    type: overrides.type ?? "article",
    collectionId: collectionIds[0] ?? null,
    collectionIds,
    tags: overrides.tags ?? [],
    savedAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
    favorite: overrides.favorite ?? false,
    status: overrides.status ?? "unread",
    progress: 0,
    thumbnail: null,
    aiSummary: null,
    captureSource: "manual",
    enrichmentStatus: "not_requested",
    enrichmentErrorCode: null,
    extractionStatus: "not_requested",
    extractionErrorCode: null,
    titleLocked: false,
    descriptionLocked: false,
    typeLocked: false,
    tagsLocked: false,
    collectionsLocked: false,
    ...overrides,
  };
}

function signals(resource) {
  return {
    id: resource.id,
    title: resource.title,
    status: resource.status,
    type: resource.type,
    tags: resource.tags,
    collectionIds: resource.collectionIds,
  };
}

function deferred() {
  let resolvePromise;
  let rejectPromise;
  const promise = new Promise((resolve, reject) => {
    resolvePromise = resolve;
    rejectPromise = reject;
  });
  return { promise, resolve: resolvePromise, reject: rejectPromise };
}

/* ------------------------------------------------------------ vocabulary */

test("Phase 11 rediscovery vocabulary and labels are complete and honest", () => {
  assert.deepEqual(
    [...REDISCOVERY_SECTIONS],
    ["forgotten", "recent_unexplored", "continue_learning", "important", "random"],
  );
  assert.deepEqual([...REDISCOVERY_DISPLAY_ORDER], [...REDISCOVERY_SECTIONS]);
  assert.deepEqual([...REDISCOVERY_DEDUPE_ORDER].sort(), [...REDISCOVERY_SECTIONS].sort());

  for (const section of REDISCOVERY_SECTIONS) {
    assert.ok(REDISCOVER_SECTION_META[section].title.length > 0, `${section} has a title`);
    assert.ok(
      REDISCOVER_SECTION_META[section].description.length > 0,
      `${section} has a description`,
    );
    assert.equal(isRediscoverSection(section), true);
  }
  assert.equal(isRediscoverSection("unknown"), false);
  assert.equal(isRediscoverSection(null), false);

  for (const reason of Object.keys(REDISCOVER_REASON_LABELS)) {
    assert.ok(REDISCOVER_REASON_BADGE_LABELS[reason], `${reason} has a badge label`);
    assert.equal(isRediscoverReason(reason), true);
    assert.doesNotMatch(REDISCOVER_REASON_LABELS[reason], /\bAI\b|viewed \d+ times/i);
  }
  assert.equal(isRediscoverReason("invented_reason"), false);
  assert.equal(asRediscoverReason("invented_reason"), "not_seen_recently");
  assert.equal(asRediscoverReason("never_opened"), "never_opened");

  assert.deepEqual(Object.keys(RECOMMENDATION_REASON_LABELS).sort(), [
    "shared_metadata",
    "similar_content",
  ]);
});

test("recommendation explanations describe only real shared signals", () => {
  const seed = makeResource({
    id: "seed",
    title: "Designing Data-Intensive Applications",
    tags: ["ai", "Design"],
    collectionIds: ["col-1"],
    type: "book",
  });
  const similar = makeResource({
    id: "similar",
    title: "Another systems book",
    tags: [],
    collectionIds: [],
    type: "article",
  });

  const similarExplanation = buildRecommendationExplanation({
    resource: similar,
    seed: signals(seed),
    reason: "similar_content",
  });
  assert.equal(similarExplanation.kind, "similar_content");
  assert.match(
    describeRecommendationExplanation(similarExplanation),
    /Similar content to “Designing Data-Intensive Applications” from your active embedding space/,
  );

  const tagged = makeResource({
    id: "tagged",
    title: "Tagged",
    tags: ["Design", "AI", "ai", "extra"],
    collectionIds: [],
    type: "article",
  });
  const tagExplanation = buildRecommendationExplanation({
    resource: tagged,
    seed: signals(seed),
    reason: "shared_metadata",
  });
  assert.equal(tagExplanation.kind, "shared_tags");
  assert.deepEqual(tagExplanation.sharedTags, ["AI", "Design"]);
  assert.match(describeRecommendationExplanation(tagExplanation), /Shares AI, Design with/);

  const collectionOnly = makeResource({
    id: "collection",
    title: "Collection sibling",
    tags: [],
    collectionIds: ["col-1", "col-1"],
    type: "article",
  });
  const collectionExplanation = buildRecommendationExplanation({
    resource: collectionOnly,
    seed: signals(seed),
    reason: "shared_metadata",
  });
  assert.equal(collectionExplanation.kind, "shared_collection");
  assert.equal(collectionExplanation.sharedCollectionCount, 1);
  assert.match(describeRecommendationExplanation(collectionExplanation), /same collection/);

  const typeOnly = makeResource({
    id: "type-only",
    title: "Same type",
    tags: [],
    collectionIds: [],
    type: "book",
  });
  const typeExplanation = buildRecommendationExplanation({
    resource: typeOnly,
    seed: signals(seed),
    reason: "shared_metadata",
  });
  assert.equal(typeExplanation.kind, "same_type");
  assert.match(describeRecommendationExplanation(typeExplanation), /same type/);

  const unrelated = makeResource({
    id: "unrelated",
    title: "Unrelated",
    tags: [],
    collectionIds: [],
    type: "video",
  });
  const unrelatedExplanation = buildRecommendationExplanation({
    resource: unrelated,
    seed: signals(seed),
    reason: "shared_metadata",
  });
  assert.equal(unrelatedExplanation.kind, "shared_metadata");
});

/* ------------------------------------------------------ recommendation ranking */

test("recommendation ranking prefers embeddings, then collections, tags and type", () => {
  const seed = makeResource({
    id: "seed",
    title: "Seed",
    tags: ["AI"],
    collectionIds: ["col-1"],
    type: "article",
  });
  const seedSignals = signals(seed);

  const similar = makeResource({ id: "similar", title: "Similar" });
  const collection = makeResource({
    id: "collection",
    title: "Collection",
    collectionIds: ["col-1"],
    type: "video",
  });
  const tag = makeResource({ id: "tag", title: "Tag", tags: ["ai"], type: "video" });
  const sameType = makeResource({ id: "same-type", title: "Same type", type: "article" });

  const similarScore = scoreRecommendation({
    resource: similar,
    seed: seedSignals,
    reason: "similar_content",
    order: 5,
  });
  const collectionScore = scoreRecommendation({
    resource: collection,
    seed: seedSignals,
    reason: "shared_metadata",
    order: 0,
  });
  const tagScore = scoreRecommendation({
    resource: tag,
    seed: seedSignals,
    reason: "shared_metadata",
    order: 0,
  });
  const typeScore = scoreRecommendation({
    resource: sameType,
    seed: seedSignals,
    reason: "shared_metadata",
    order: 0,
  });

  assert.ok(similarScore > collectionScore);
  assert.ok(collectionScore > tagScore);
  assert.ok(tagScore > typeScore);
  assert.ok(
    scoreRecommendation({
      resource: collection,
      seed: seedSignals,
      reason: "shared_metadata",
      order: 0,
    }) >
      scoreRecommendation({
        resource: collection,
        seed: seedSignals,
        reason: "shared_metadata",
        order: 9,
      }),
    "earlier SQL order breaks ties",
  );
});

test("recommendation ranking suppresses self, archived, excluded, unrelated and duplicate candidates", () => {
  const seed = makeResource({ id: "seed", title: "Seed", tags: ["AI"], collectionIds: ["c1"] });
  const seedSignals = signals(seed);
  const self = makeResource({ id: "seed", title: "Self", tags: ["AI"] });
  const archived = makeResource({ id: "archived", status: "archived", tags: ["AI"] });
  const excluded = makeResource({ id: "excluded", tags: ["AI"] });
  const unrelated = makeResource({
    id: "unrelated",
    tags: ["cooking"],
    collectionIds: ["c2"],
    type: "video",
  });
  const duplicate = makeResource({ id: "duplicate", tags: ["AI"], collectionIds: ["c1"] });
  const other = makeResource({ id: "other", tags: ["AI"] });

  const ranked = rankRecommendations(
    [
      { resource: self, seed: seedSignals, seedId: "seed", reason: "shared_metadata", order: 0 },
      {
        resource: archived,
        seed: seedSignals,
        seedId: "seed",
        reason: "shared_metadata",
        order: 1,
      },
      {
        resource: excluded,
        seed: seedSignals,
        seedId: "seed",
        reason: "shared_metadata",
        order: 2,
      },
      {
        resource: unrelated,
        seed: seedSignals,
        seedId: "seed",
        reason: "shared_metadata",
        order: 3,
      },
      {
        resource: duplicate,
        seed: seedSignals,
        seedId: "seed",
        reason: "shared_metadata",
        order: 4,
      },
      {
        resource: duplicate,
        seed: seedSignals,
        seedId: "seed",
        reason: "similar_content",
        order: 5,
      },
      { resource: other, seed: seedSignals, seedId: "seed", reason: "shared_metadata", order: 6 },
    ],
    { limit: 5, excludeIds: ["excluded"] },
  );

  assert.deepEqual(
    ranked.map((item) => item.resource.id),
    ["duplicate", "other"],
  );
  assert.equal(ranked[0].reason, "similar_content");
  assert.equal(ranked[0].explanation.kind, "similar_content");
  assert.equal(ranked[1].explanation.kind, "shared_tags");
  assert.equal(rankRecommendations([], { limit: 4 }).length, 0);
  assert.equal(rankRecommendations([], { limit: 99 }).length, 0);
  assert.equal(
    rankRecommendations(
      Array.from({ length: 20 }, (_, index) => ({
        resource: makeResource({ id: `r-${index}`, tags: ["AI"] }),
        seed: seedSignals,
        seedId: "seed",
        reason: "shared_metadata",
        order: index,
      })),
      { limit: 99 },
    ).length,
    12,
    "limit is clamped to 12",
  );
});

/* ---------------------------------------------------- rediscovery feed dedupe */

test("rediscovery feed dedupes across sections by priority and removes dismissed, excluded and archived rows", () => {
  const shared = makeResource({ id: "shared", title: "Shared" });
  const dismissed = makeResource({ id: "dismissed", title: "Dismissed" });
  const excluded = makeResource({ id: "excluded", title: "Excluded" });
  const archived = makeResource({ id: "archived", title: "Archived", status: "archived" });
  const important = makeResource({ id: "important", title: "Important" });

  const built = buildRediscoveryFeed(
    {
      forgotten: [
        { resource: shared, reason: "never_opened" },
        { resource: dismissed, reason: "never_opened" },
        { resource: excluded, reason: "never_opened" },
        { resource: archived, reason: "never_opened" },
      ],
      continue_learning: [{ resource: shared, reason: "continue_learning" }],
      important: [{ resource: important, reason: "marked_important" }],
    },
    { dismissedIds: ["dismissed"], excludeIds: ["excluded"] },
  );

  assert.equal(built.duplicateCount, 1);
  assert.deepEqual(
    built.sections.map((section) => section.section),
    ["continue_learning", "important"],
  );
  assert.deepEqual(
    built.sections.find((section) => section.section === "continue_learning").items,
    [{ resource: shared, reason: "continue_learning" }],
  );
  assert.equal(
    built.sections.some((section) => section.section === "forgotten"),
    false,
    "the forgotten section only contained duplicates, dismissed, excluded and archived rows",
  );
  assert.equal(
    built.items.some((item) => item.resource.id === "shared"),
    true,
    "the duplicate survives only in its highest-priority section",
  );
  assert.equal(
    built.items.some((item) => item.resource.id === "dismissed"),
    false,
  );
  assert.equal(
    built.items.some((item) => item.resource.id === "excluded"),
    false,
  );
  assert.equal(
    built.items.some((item) => item.resource.id === "archived"),
    false,
  );
  assert.equal(built.items.length, 2);

  const empty = buildRediscoveryFeed({});
  assert.deepEqual(empty, { sections: [], items: [], duplicateCount: 0 });

  const fallbackReason = buildRediscoveryFeed({
    forgotten: [{ resource: important, reason: "not_a_real_reason" }],
  });
  assert.equal(fallbackReason.items[0].reason, "not_seen_recently");
});

test("appendUniqueRediscoveryItems keeps paginated pages free of duplicates and archived rows", () => {
  const first = makeResource({ id: "first" });
  const second = makeResource({ id: "second" });
  const third = makeResource({ id: "third" });
  const archived = makeResource({ id: "archived", status: "archived" });

  const existing = [{ resource: first, reason: "never_opened" }];
  const merged = appendUniqueRediscoveryItems(
    existing,
    [
      { resource: first, reason: "never_opened" },
      { resource: second, reason: "not_seen_recently" },
      { resource: third, reason: "not_a_real_reason" },
      { resource: archived, reason: "never_opened" },
    ],
    ["third"],
  );

  assert.equal(merged.added, 1);
  assert.deepEqual(
    merged.items.map((item) => item.resource.id),
    ["first", "second"],
  );
  assert.equal(merged.items[1].reason, "not_seen_recently");
  assert.equal(existing.length, 1, "input array is not mutated");
});

/* ------------------------------------------------ rediscovery feed core */

function makeRediscoveryDeps({ sections = {}, legacy = { rows: [] }, resources = [] } = {}) {
  const calls = { feedSection: [], legacyRediscover: [], hydrateResources: [] };
  const byId = new Map(resources.map((item) => [item.id, item]));
  return {
    calls,
    deps: {
      feedSection: async (input) => {
        calls.feedSection.push(input);
        const result = sections[input.section];
        if (typeof result === "function") return result(input);
        return result ?? { rows: [] };
      },
      legacyRediscover: async (input) => {
        calls.legacyRediscover.push(input);
        return legacy ?? { rows: [] };
      },
      hydrateResources: async (ids) => {
        calls.hydrateResources.push([...ids]);
        return ids.map((id) => byId.get(id)).filter(Boolean);
      },
    },
  };
}

test("rediscovery feed handles an empty library and clamps requested sections", async () => {
  const { calls, deps } = makeRediscoveryDeps();
  const result = await buildRediscoveryFeedFromDeps(deps);

  assert.deepEqual(result, { sections: [], items: [], storageReady: true });
  assert.equal(calls.feedSection.length, REDISCOVERY_SECTIONS.length);
  assert.deepEqual(
    calls.feedSection.map((call) => call.section),
    [...REDISCOVERY_SECTIONS],
  );
  for (const call of calls.feedSection) {
    assert.equal(call.offset, 0);
    assert.equal(call.limit, REDISCOVERY_DEFAULT_LIMITS[call.section]);
  }
  assert.equal(calls.hydrateResources.length, 0);
  assert.equal(calls.legacyRediscover.length, 0);

  const none = await buildRediscoveryFeedFromDeps(deps, { sections: [] });
  assert.deepEqual(none, { sections: [], items: [], storageReady: true });

  const { calls: boundedCalls, deps: boundedDeps } = makeRediscoveryDeps();
  await buildRediscoveryFeedFromDeps(boundedDeps, {
    sections: ["forgotten", "unknown-section", "forgotten"],
    limits: { forgotten: 999 },
  });
  assert.equal(boundedCalls.feedSection.length, 1);
  assert.equal(boundedCalls.feedSection[0].limit, 24);
  assert.equal(clampRediscoveryLimit(undefined, 6), 6);
  assert.equal(clampRediscoveryLimit(0, 6), 1);
  assert.equal(clampRediscoveryLimit(-5, 6), 1);
  assert.equal(clampRediscoveryLimit(Number.NaN, 4), 4);
});

test("rediscovery feed dedupes across sections, reports hasMore and hydrates once", async () => {
  const shared = makeResource({ id: "shared" });
  const recent = makeResource({ id: "recent" });
  const archived = makeResource({ id: "archived", status: "archived" });
  const learningResources = Array.from({ length: 4 }, (_, index) =>
    makeResource({ id: `learning-${index}` }),
  );
  const { calls, deps } = makeRediscoveryDeps({
    sections: {
      forgotten: {
        rows: [
          { resource_id: "shared", match_reason: "never_opened" },
          { resource_id: "archived", match_reason: "never_opened" },
        ],
      },
      recent_unexplored: {
        rows: [
          { resource_id: "shared", match_reason: "recently_saved_unexplored" },
          { resource_id: "recent", match_reason: "recently_saved_unexplored" },
        ],
      },
      continue_learning: {
        rows: Array.from({ length: 4 }, (_, index) => ({
          resource_id: `learning-${index}`,
          match_reason: "continue_learning",
        })),
      },
    },
    resources: [shared, recent, archived, ...learningResources],
  });

  const result = await buildRediscoveryFeedFromDeps(deps, {
    sections: ["forgotten", "recent_unexplored", "continue_learning"],
    limits: { forgotten: 2, recent_unexplored: 2, continue_learning: 4 },
  });

  assert.equal(result.storageReady, true);
  assert.deepEqual(
    result.sections.map((section) => section.section),
    ["recent_unexplored", "continue_learning"],
  );
  const recentSection = result.sections.find((section) => section.section === "recent_unexplored");
  assert.deepEqual(
    recentSection.items.map((item) => item.resource.id),
    ["shared", "recent"],
  );
  assert.equal(recentSection.hasMore, true, "raw row count equals the limit");
  assert.equal(recentSection.nextOffset, 2);

  const learning = result.sections.find((section) => section.section === "continue_learning");
  assert.equal(learning.items.length, 4);
  assert.equal(learning.hasMore, true, "raw row count equals the limit");
  assert.equal(
    result.sections.some((section) => section.section === "forgotten"),
    false,
    "archived and duplicate rows were removed, leaving the section empty",
  );

  assert.equal(calls.hydrateResources.length, 1);
  assert.deepEqual(
    [...calls.hydrateResources[0]].sort(),
    ["archived", "learning-0", "learning-1", "learning-2", "learning-3", "recent", "shared"].sort(),
    "duplicate ids are hydrated once",
  );
});

test("rediscovery feed falls back to the Phase 7 helper and reports missing storage honestly", async () => {
  const older = makeResource({ id: "older", title: "Older" });
  const missingNew = { error: { code: "PGRST202", message: "Could not find the function" } };

  const fallback = makeRediscoveryDeps({
    sections: {
      forgotten: { rows: [], ...missingNew },
      recent_unexplored: { rows: [], ...missingNew },
      continue_learning: { rows: [], ...missingNew },
      important: { rows: [], ...missingNew },
      random: { rows: [], ...missingNew },
    },
    legacy: { rows: [{ resource_id: "older", match_reason: "never_opened" }] },
    resources: [older],
  });
  const result = await buildRediscoveryFeedFromDeps(fallback.deps);
  assert.equal(result.storageReady, false);
  assert.deepEqual(
    result.items.map((item) => item.resource.id),
    ["older"],
  );
  assert.equal(fallback.calls.legacyRediscover.length, 1);
  assert.equal(fallback.calls.legacyRediscover[0].limit, 6);
  assert.equal(result.sections[0].section, "forgotten");

  const noLegacy = makeRediscoveryDeps({
    sections: { forgotten: { rows: [], ...missingNew } },
    legacy: { rows: [], error: { code: "42883", message: "function does not exist" } },
  });
  assert.deepEqual(await buildRediscoveryFeedFromDeps(noLegacy.deps, { sections: ["forgotten"] }), {
    sections: [],
    items: [],
    storageReady: false,
  });

  const emptyLegacy = makeRediscoveryDeps({
    sections: { forgotten: { rows: [], ...missingNew } },
    legacy: { rows: [] },
  });
  assert.deepEqual(
    await buildRediscoveryFeedFromDeps(emptyLegacy.deps, { sections: ["forgotten"] }),
    {
      sections: [],
      items: [],
      storageReady: false,
    },
  );

  const genericFailure = makeRediscoveryDeps({
    sections: {
      forgotten: {
        rows: [],
        error: { code: "500", message: "raw database secret detail" },
      },
    },
  });
  await assert.rejects(
    buildRediscoveryFeedFromDeps(genericFailure.deps, { sections: ["forgotten"] }),
    /getRediscoveryFeed failed: raw database secret detail/,
  );
  assert.equal(genericFailure.calls.legacyRediscover.length, 0);

  assert.deepEqual(parseRediscoverRows(null), []);
  assert.deepEqual(
    parseRediscoverRows([{ resource_id: "x", match_reason: "never_opened" }, { bad: true }]),
    [{ resource_id: "x", match_reason: "never_opened" }],
  );
});

test("load more pagination is bounded, advances the raw offset and filters shown ids", async () => {
  const rows = Array.from({ length: 6 }, (_, index) => ({
    resource_id: `r-${index}`,
    match_reason: "never_opened",
  }));
  const resources = [
    ...Array.from({ length: 6 }, (_, index) => makeResource({ id: `r-${index}` })),
    makeResource({ id: "archived", status: "archived" }),
  ];
  const { calls, deps } = makeRediscoveryDeps({
    sections: {
      forgotten: {
        rows: [
          rows[0],
          rows[1],
          rows[2],
          rows[3],
          rows[4],
          { resource_id: "archived", match_reason: "never_opened" },
        ],
      },
    },
    resources,
  });

  const result = await buildMoreRediscoveryFromDeps(deps, {
    section: "forgotten",
    offset: 6,
    limit: 6,
    excludeIds: ["r-0", "r-1"],
  });
  assert.equal(result.storageReady, true);
  assert.deepEqual(
    result.items.map((item) => item.resource.id),
    ["r-2", "r-3", "r-4"],
  );
  assert.equal(result.nextOffset, 12);
  assert.equal(result.hasMore, true);
  assert.deepEqual(calls.feedSection[0], { section: "forgotten", limit: 6, offset: 6 });

  const bounded = makeRediscoveryDeps();
  const emptyPage = await buildMoreRediscoveryFromDeps(bounded.deps, {
    section: "not-real",
    offset: 9999,
    limit: 999,
    excludeIds: Array.from({ length: 80 }, (_, index) => `id-${index}`),
  });
  assert.equal(emptyPage.items.length, 0);
  assert.equal(emptyPage.nextOffset, 200);
  assert.equal(emptyPage.hasMore, false);
  assert.deepEqual(bounded.calls.feedSection[0], {
    section: "forgotten",
    limit: 12,
    offset: 200,
  });
  assert.equal(bounded.calls.hydrateResources.length, 0);

  const missing = makeRediscoveryDeps({
    sections: {
      forgotten: {
        rows: [],
        error: { code: "PGRST205", message: "Could not find table" },
      },
    },
  });
  assert.deepEqual(
    await buildMoreRediscoveryFromDeps(missing.deps, { section: "forgotten", offset: 3 }),
    { items: [], nextOffset: 3, hasMore: false, storageReady: false },
  );

  const failing = makeRediscoveryDeps({
    sections: {
      forgotten: {
        rows: [],
        error: { code: "500", message: "database unavailable" },
      },
    },
  });
  await assert.rejects(
    buildMoreRediscoveryFromDeps(failing.deps, { section: "forgotten", offset: 0 }),
    /loadMoreRediscovery failed/,
  );
});

/* -------------------------------------------- personalized recommendations */

function makeRecommendationDeps({
  context = { provider: null, model: null, embeddingVersion: null },
  contextError = null,
  seeds = [],
  rpcResults = {},
  resources = [],
  rpcError = null,
} = {}) {
  const calls = {
    loadEmbeddingContext: 0,
    loadSeedIds: 0,
    recommendRelated: [],
    hydrateResources: [],
  };
  const byId = new Map(resources.map((item) => [item.id, item]));
  return {
    calls,
    deps: {
      loadEmbeddingContext: async () => {
        calls.loadEmbeddingContext += 1;
        if (contextError) throw contextError;
        return context;
      },
      loadSeedIds: async () => {
        calls.loadSeedIds += 1;
        return seeds;
      },
      recommendRelated: async (input) => {
        calls.recommendRelated.push(input);
        if (rpcError) return { rows: [], error: rpcError };
        const value = rpcResults[input.resourceId];
        if (typeof value === "function") return value(input);
        return { rows: value ?? [] };
      },
      hydrateResources: async (ids) => {
        calls.hydrateResources.push([...ids]);
        return ids.map((id) => byId.get(id)).filter(Boolean);
      },
    },
  };
}

test("personalized recommendations work without AI credentials and explain real metadata", async () => {
  const seed = makeResource({ id: "seed", title: "Saved favourite", tags: ["AI"], favorite: true });
  const candidate = makeResource({
    id: "candidate",
    title: "Related article",
    tags: ["ai", "Design"],
    type: "video",
  });
  const unrelated = makeResource({
    id: "unrelated",
    title: "Unrelated",
    tags: ["cooking"],
    type: "video",
  });
  const { calls, deps } = makeRecommendationDeps({
    contextError: new Error("no provider configured"),
    seeds: ["seed", "seed"],
    rpcResults: {
      seed: [
        { recommended_resource_id: "candidate", match_reason: "shared_metadata" },
        { recommended_resource_id: "unrelated", match_reason: "shared_metadata" },
        { recommended_resource_id: "seed", match_reason: "shared_metadata" },
      ],
    },
    resources: [seed, candidate, unrelated],
  });

  const result = await buildPersonalizedRecommendations(deps, 4);
  assert.equal(result.storageReady, true);
  assert.equal(result.usedEmbeddings, false);
  assert.deepEqual(
    result.items.map((item) => item.resource.id),
    ["candidate"],
    "unrelated and self candidates are dropped",
  );
  assert.equal(result.items[0].reason, "shared_metadata");
  assert.equal(result.items[0].explanation.kind, "shared_tags");
  assert.deepEqual(result.items[0].explanation.sharedTags, ["ai"]);
  assert.equal(result.items[0].explanation.seedTitle, "Saved favourite");

  assert.equal(calls.recommendRelated.length, 1, "duplicate seeds are deduplicated");
  assert.deepEqual(calls.recommendRelated[0], {
    resourceId: "seed",
    provider: null,
    model: null,
    embeddingVersion: null,
    limit: 4,
  });
  assert.equal(calls.hydrateResources.length, 1);
});

test("personalized recommendations reuse the active embedding space when available", async () => {
  const seed = makeResource({ id: "seed", title: "Seed", tags: [] });
  const candidate = makeResource({ id: "candidate", title: "Similar", tags: [] });
  const { calls, deps } = makeRecommendationDeps({
    context: { provider: "google_gemini", model: "gemini-embedding-001", embeddingVersion: 1 },
    seeds: ["seed"],
    rpcResults: {
      seed: [{ recommended_resource_id: "candidate", match_reason: "similar_content" }],
    },
    resources: [seed, candidate],
  });

  const result = await buildPersonalizedRecommendations(deps, 2);
  assert.equal(result.storageReady, true);
  assert.equal(result.usedEmbeddings, true);
  assert.equal(result.items[0].reason, "similar_content");
  assert.equal(result.items[0].explanation.kind, "similar_content");
  assert.equal(calls.recommendRelated[0].provider, "google_gemini");
  assert.equal(calls.recommendRelated[0].model, "gemini-embedding-001");
  assert.equal(calls.recommendRelated[0].embeddingVersion, 1);

  const safe = await loadEmbeddingContextSafely(async () => {
    throw new Error("settings unavailable");
  });
  assert.deepEqual(safe, { provider: null, model: null, embeddingVersion: null });
  const mapped = await loadEmbeddingContextSafely(async () => ({
    provider: "nvidia_nemotron",
    model: "nvidia/llama-nemotron-embed-1b-v2",
    embeddingVersion: 1,
  }));
  assert.equal(mapped.provider, "nvidia_nemotron");
});

test("personalized recommendations handle empty libraries, missing storage and duplicate candidates", async () => {
  const empty = makeRecommendationDeps();
  const emptyResult = await buildPersonalizedRecommendations(empty.deps);
  assert.deepEqual(emptyResult, { items: [], storageReady: true, usedEmbeddings: false });
  assert.equal(empty.calls.recommendRelated.length, 0);
  assert.equal(empty.calls.hydrateResources.length, 0);

  const missing = makeRecommendationDeps({
    seeds: ["seed"],
    rpcError: { code: "PGRST202", message: "Could not find the function" },
  });
  assert.deepEqual(await buildPersonalizedRecommendations(missing.deps), {
    items: [],
    storageReady: false,
    usedEmbeddings: false,
  });

  const failing = makeRecommendationDeps({
    seeds: ["seed"],
    rpcError: { code: "500", message: "raw failure" },
  });
  await assert.rejects(
    buildPersonalizedRecommendations(failing.deps),
    /getPersonalizedRecommendations failed: raw failure/,
  );

  const seedA = makeResource({ id: "seed-a", title: "Seed A", tags: ["AI"] });
  const seedB = makeResource({ id: "seed-b", title: "Seed B", tags: ["AI"] });
  const shared = makeResource({ id: "shared", title: "Shared", tags: ["AI"] });
  const archived = makeResource({ id: "archived", title: "Archived", status: "archived" });
  const { calls, deps } = makeRecommendationDeps({
    seeds: ["seed-a", "seed-b", "seed-c"],
    rpcResults: {
      "seed-a": [
        { recommended_resource_id: "shared", match_reason: "shared_metadata" },
        { recommended_resource_id: "archived", match_reason: "shared_metadata" },
      ],
      "seed-b": [{ recommended_resource_id: "shared", match_reason: "similar_content" }],
    },
    resources: [seedA, seedB, shared, archived],
  });
  const deduped = await buildPersonalizedRecommendations(deps, 5);
  assert.equal(calls.recommendRelated.length, 2, "only the first two seeds are used");
  assert.deepEqual(
    deduped.items.map((item) => item.resource.id),
    ["shared"],
  );
  assert.equal(deduped.items[0].reason, "similar_content");
  assert.equal(deduped.items[0].explanation.seedTitle, "Seed B");
  assert.equal(deduped.usedEmbeddings, true);
});

test("related recommendations filter self, archived and unrelated rows and respect missing storage", async () => {
  const source = makeResource({
    id: "source",
    title: "Source",
    tags: ["AI"],
    collectionIds: ["c1"],
  });
  const related = makeResource({ id: "related", title: "Related", tags: ["AI"], type: "video" });
  const archived = makeResource({
    id: "archived",
    title: "Archived",
    status: "archived",
    tags: ["AI"],
  });
  const unrelated = makeResource({
    id: "unrelated",
    title: "Unrelated",
    tags: ["cooking"],
    type: "video",
  });

  const calls = [];
  const deps = {
    loadEmbeddingContext: async () => {
      throw new Error("missing credentials");
    },
    recommendRelated: async (input) => {
      calls.push(input);
      return {
        rows: [
          { recommended_resource_id: "related", match_reason: "shared_metadata" },
          { recommended_resource_id: "source", match_reason: "shared_metadata" },
          { recommended_resource_id: "archived", match_reason: "shared_metadata" },
          { recommended_resource_id: "unrelated", match_reason: "shared_metadata" },
        ],
      };
    },
    hydrateResources: async () => [source, related, archived, unrelated],
  };

  const result = await buildRelatedRecommendations(deps, "source", 4);
  assert.equal(result.storageReady, true);
  assert.equal(result.usedEmbeddings, false);
  assert.deepEqual(
    result.items.map((item) => item.resource.id),
    ["related"],
  );
  assert.equal(result.items[0].explanation.kind, "shared_tags");
  assert.equal(calls[0].provider, null);
  assert.equal(calls[0].limit, 4);

  const missing = await buildRelatedRecommendations(
    {
      loadEmbeddingContext: async () => ({ provider: null, model: null, embeddingVersion: null }),
      recommendRelated: async () => ({
        rows: [],
        error: { code: "42883", message: "does not exist" },
      }),
      hydrateResources: async () => [],
    },
    "source",
    99,
  );
  assert.deepEqual(missing, { items: [], storageReady: false, usedEmbeddings: false });

  const empty = await buildRelatedRecommendations(
    {
      loadEmbeddingContext: async () => ({ provider: null, model: null, embeddingVersion: null }),
      recommendRelated: async () => ({ rows: [] }),
      hydrateResources: async () => [],
    },
    "source",
  );
  assert.deepEqual(empty, { items: [], storageReady: true, usedEmbeddings: false });
});

/* ------------------------------------------------------------ validation */

test("request schemas validate identifiers and bound pagination input", () => {
  const uuid = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  assert.equal(rediscoveryResourceInputSchema.safeParse({ resourceId: uuid }).success, true);
  assert.equal(
    rediscoveryResourceInputSchema.safeParse({ resourceId: "not-a-uuid" }).success,
    false,
  );

  assert.equal(
    loadMoreRediscoveryInputSchema.safeParse({
      section: "forgotten",
      offset: 0,
      limit: 6,
      excludeIds: [uuid],
    }).success,
    true,
  );
  assert.equal(
    loadMoreRediscoveryInputSchema.safeParse({ section: "unknown", offset: 0 }).success,
    false,
  );
  assert.equal(
    loadMoreRediscoveryInputSchema.safeParse({ section: "forgotten", offset: -1 }).success,
    false,
  );
  assert.equal(
    loadMoreRediscoveryInputSchema.safeParse({ section: "forgotten", offset: 201 }).success,
    false,
  );
  assert.equal(
    loadMoreRediscoveryInputSchema.safeParse({ section: "forgotten", offset: 0, limit: 13 })
      .success,
    false,
  );
  assert.equal(
    loadMoreRediscoveryInputSchema.safeParse({
      section: "forgotten",
      offset: 0,
      excludeIds: Array.from({ length: 49 }, () => uuid),
    }).success,
    false,
  );
  assert.equal(
    loadMoreRediscoveryInputSchema.safeParse({
      section: "forgotten",
      offset: 0,
      excludeIds: ["not-a-uuid"],
    }).success,
    false,
  );

  assert.equal(loadRelatedResourcesInputSchema.safeParse({ resourceId: uuid }).success, true);
  assert.equal(
    loadRelatedResourcesInputSchema.safeParse({ resourceId: uuid, limit: 12 }).success,
    true,
  );
  assert.equal(
    loadRelatedResourcesInputSchema.safeParse({ resourceId: uuid, limit: 13 }).success,
    false,
  );
  assert.equal(loadRelatedResourcesInputSchema.safeParse({ resourceId: "bad" }).success, false);
});

/* ------------------------------------------- timeout and stale response guards */

test("load-more requests time out, resolve normally and ignore stale responses", async () => {
  const slow = deferred();
  const timeoutPromise = withTimeout(slow.promise, 10);
  await assert.rejects(timeoutPromise, (error) => isTimeoutError(error));
  // A late response after the timeout must not crash the process.
  slow.resolve({ ok: true });

  const fast = await withTimeout(Promise.resolve({ ok: true, data: { items: [] } }), 500);
  assert.deepEqual(fast, { ok: true, data: { items: [] } });

  const view = readSource("src", "features", "rediscover", "rediscover-view.tsx");
  assert.match(view, /seqBySection/);
  assert.match(view, /mountedRef/);
  assert.match(view, /withTimeout\(/);
  assert.match(view, /isTimeoutError\(/);
  assert.match(view, /seqBySection\.current\[section\] !== seq/);
  assert.match(view, /disabled=\{isLoading\}/);
  assert.match(view, /Try again/);
  assert.match(view, /Loading…/);

  const related = readSource(
    "src",
    "features",
    "recommendations",
    "related-resources-disclosure.tsx",
  );
  assert.match(related, /requestSeq/);
  assert.match(related, /mounted\.current/);
  assert.match(related, /withTimeout\(/);
  assert.match(related, /seq !== requestSeq\.current/);
});

/* -------------------------------------------------------- dashboard wiring */

test("Overview and /rediscover integrate sections, recommendations, actions and recovery states", () => {
  const overviewPage = readSource("src", "app", "(app)", "page.tsx");
  assert.match(overviewPage, /getRediscoveryPreview/);
  assert.match(overviewPage, /getPersonalizedRecommendations/);
  assert.match(overviewPage, /loadPreview/);
  assert.match(overviewPage, /Promise\.all/);
  assert.match(overviewPage, /rediscovery=\{rediscovery\}/);
  assert.match(overviewPage, /recommendations=\{recommendations\.items\}/);

  const overviewView = readSource("src", "features", "dashboard", "overview-view.tsx");
  assert.match(overviewView, /Rediscover and recommendations/);
  assert.match(overviewView, /showRediscoverySection/);
  assert.match(overviewView, /href="\/rediscover"/);
  assert.match(overviewView, /REDISCOVER_REASON_BADGE_LABELS/);
  assert.match(overviewView, /describeRecommendationExplanation/);
  assert.match(overviewView, /RediscoverResult/);
  assert.match(overviewView, /Recommendation/);

  const rediscoverPage = readSource("src", "app", "(app)", "rediscover", "page.tsx");
  assert.match(rediscoverPage, /Promise\.allSettled/);
  assert.match(rediscoverPage, /getRediscoveryFeed/);
  assert.match(rediscoverPage, /getPersonalizedRecommendations/);
  assert.match(rediscoverPage, /loadError=\{rediscoveryResult\.status === "rejected"\}/);
  assert.match(
    rediscoverPage,
    /recommendationsError=\{recommendationsResult\.status === "rejected"\}/,
  );

  const view = readSource("src", "features", "rediscover", "rediscover-view.tsx");
  assert.match(view, /REDISCOVER_SECTION_META/);
  assert.match(view, /dismissRecommendationAction/);
  assert.match(view, /markResourceRevisitedAction/);
  assert.match(view, /loadMoreRediscoveryAction/);
  assert.match(view, /toggleFavoriteAction/);
  assert.match(view, /setResourceStatusAction/);
  assert.match(view, /ReminderDialog/);
  assert.match(view, /RelatedResourcesDisclosure/);
  assert.match(view, /Load more from/);
  assert.match(view, /Could not load rediscovery/);
  assert.match(view, /Could not load recommendations/);
  assert.match(view, /Nothing to rediscover yet/);
  assert.match(view, /router\.refresh\(\)/);
  assert.match(view, /Dismiss/);
  assert.match(view, /Revisited/);
  assert.match(view, /Remind me/);
  assert.doesNotMatch(view, /Phase 7 migration/);
});

/* ----------------------------------------------------- server boundary checks */

test("server queries and actions stay bounded, user-scoped and free of provider calls", () => {
  const recommendationQueries = readSource("src", "features", "recommendations", "queries.ts");
  const recommendationCore = readSource(
    "src",
    "features",
    "recommendations",
    "recommendation-core.ts",
  );
  const rediscoveryQueries = readSource("src", "features", "rediscover", "queries.ts");
  const rediscoveryCore = readSource("src", "features", "rediscover", "rediscovery-core.ts");
  const rediscoveryActions = readSource("src", "features", "rediscover", "actions.ts");
  const recommendationActions = readSource("src", "features", "recommendations", "actions.ts");

  for (const source of [
    recommendationQueries,
    recommendationCore,
    rediscoveryQueries,
    rediscoveryCore,
  ]) {
    assert.doesNotMatch(source, /\bfetch\(/, "no provider or external network call");
    assert.doesNotMatch(source, /generateContent|generateText|generateObject/);
  }
  assert.match(recommendationQueries, /^import "server-only";/);
  assert.match(rediscoveryQueries, /^import "server-only";/);
  assert.match(recommendationQueries, /loadActiveEmbeddingContext/);
  assert.doesNotMatch(recommendationQueries, /user_ai_credentials/);
  assert.doesNotMatch(recommendationQueries, /api_key|apiKey|encrypted/i);
  assert.match(recommendationQueries, /p_limit: input\.limit/);
  assert.match(recommendationQueries, /recommend_related_resources/);
  assert.match(rediscoveryQueries, /get_rediscovery_feed/);
  assert.match(rediscoveryQueries, /rediscover_resources/);
  assert.match(rediscoveryQueries, /const userId = claims\?\.claims\?\.sub/);
  assert.match(recommendationQueries, /\.eq\("user_id", userId\)/);

  assert.match(rediscoveryActions, /from\("resource_feedback"\)/);
  assert.match(rediscoveryActions, /onConflict: "user_id,resource_id"/);
  assert.match(rediscoveryActions, /dismissed_at/);
  assert.match(rediscoveryActions, /revisited_at/);
  assert.match(rediscoveryActions, /revalidatePath\("\/", "layout"\)/);
  assert.doesNotMatch(rediscoveryActions, /\.from\("resources"\)/);
  assert.doesNotMatch(rediscoveryActions, /\.delete\(/);
  assert.doesNotMatch(rediscoveryActions, /archiveResourceAction|deleteResourceAction/);
  assert.match(rediscoveryActions, /Your session has ended/);
  assert.match(rediscoveryActions, /storage_not_ready/);

  assert.match(recommendationActions, /getRelatedResources/);
  assert.match(recommendationActions, /hasSession/);
  assert.doesNotMatch(recommendationActions, /fetch\(|generateContent|api_key|apiKey/);
});

/* ---------------------------------------------------- migration invariants */

test("Phase 11 migration adds owner-scoped feedback, bounded feed RPC and feedback-aware recommendations", () => {
  const files = readdirSync(MIGRATIONS_ROOT)
    .filter((name) => name.endsWith(".sql"))
    .sort();
  assert.ok(files.includes(PHASE11_MIGRATION));
  assert.ok(files.includes("20261223100000_performance_thumbnails.sql"));
  assert.ok(
    files.indexOf(PHASE11_MIGRATION) < files.indexOf("20261223100000_performance_thumbnails.sql"),
  );
  assert.ok(
    files.indexOf("20261222018000_phase9_duplicate_resource_hardening.sql") <
      files.indexOf(PHASE11_MIGRATION),
  );

  const sql = migrationText();
  const normalized = sql.toLowerCase().replace(/\s+/g, " ");

  // Idempotent and non-destructive.
  assert.match(normalized, /create table if not exists public\.resource_feedback/);
  assert.match(normalized, /create index if not exists resource_feedback_dismissed_idx/);
  assert.match(normalized, /create index if not exists resource_feedback_revisited_idx/);
  assert.match(normalized, /create or replace function public\.get_rediscovery_feed/);
  assert.match(normalized, /create or replace function public\.recommend_related_resources/);
  assert.doesNotMatch(normalized, /\bdrop table\b/);
  assert.doesNotMatch(normalized, /\bdelete from\b/);
  assert.doesNotMatch(normalized, /\btruncate\b/);
  assert.doesNotMatch(normalized, /\bupdate public\.resources\b/);

  // Feedback table is owner-scoped, composite-FK protected and least privilege.
  assert.match(normalized, /primary key \(user_id, resource_id\)/);
  assert.match(
    normalized,
    /foreign key \(resource_id, user_id\) references public\.resources \(id, user_id\) on delete cascade/,
  );
  assert.match(normalized, /check \(dismissed_at is not null or revisited_at is not null\)/);
  assert.match(normalized, /alter table public\.resource_feedback enable row level security/);
  assert.match(
    normalized,
    /revoke all on table public\.resource_feedback from public, anon, authenticated, service_role/,
  );
  assert.match(
    normalized,
    /grant select, insert, update, delete on table public\.resource_feedback to authenticated/,
  );
  for (const action of ["select", "insert", "update", "delete"]) {
    assert.match(
      normalized,
      new RegExp(
        `create policy resource_feedback_${action}_own on public\\.resource_feedback for ${action} to authenticated`,
      ),
    );
  }
  assert.ok((normalized.match(/user_id = \(select auth\.uid\(\)\)/g) ?? []).length >= 4);

  // Sectioned feed RPC is security definer, owner-scoped, bounded and excludes feedback.
  const feedStart = normalized.indexOf("create or replace function public.get_rediscovery_feed");
  const feedEnd = normalized.indexOf(
    "create or replace function public.recommend_related_resources",
  );
  const feed = normalized.slice(feedStart, feedEnd);
  assert.match(feed, /security definer/);
  assert.match(feed, /set search_path = ''/);
  assert.match(feed, /v_user_id uuid := auth\.uid\(\)/);
  for (const section of [
    "forgotten",
    "recent_unexplored",
    "continue_learning",
    "important",
    "random",
  ]) {
    assert.match(feed, new RegExp(`p_section = '${section}'`));
  }
  assert.match(feed, /r\.user_id = v_user_id/);
  assert.match(feed, /r\.status <> 'archived'/);
  assert.match(feed, /interval '14 days'/);
  assert.match(feed, /f\.dismissed_at is null/);
  assert.match(feed, /f\.revisited_at <= now\(\) - interval '14 days'/);
  assert.match(feed, /to_char\(now\(\) at time zone 'utc', 'yyyy-mm-dd'\)/);
  assert.match(feed, /md5\(/);
  assert.match(feed, /least\(greatest\(coalesce\(p_limit, 6\), 1\), 24\)/);
  assert.match(feed, /least\(greatest\(coalesce\(p_offset, 0\), 0\), 200\)/);
  assert.match(feed, /n\.user_id = v_user_id/);
  assert.match(feed, /h\.user_id = v_user_id/);

  // Recommendations keep the verified provider-space contract and filter feedback.
  const recStart = normalized.indexOf(
    "create or replace function public.recommend_related_resources",
  );
  const rec = normalized.slice(recStart);
  assert.match(rec, /operator\(extensions\.<=>\)/);
  assert.match(rec, /p_provider in \('google_gemini', 'nvidia_nemotron'\)/);
  assert.match(rec, /e\.status = 'ready'/);
  assert.match(rec, /e\.resource_id <> p_resource_id/);
  assert.match(rec, /r\.id <> p_resource_id/);
  assert.match(rec, /e\.user_id = v_user_id/);
  assert.match(rec, /r\.user_id = v_user_id/);
  assert.match(rec, /not \(r\.id = any \(v_seen\)\)/);
  assert.match(rec, /from public\.resource_feedback f/);
  assert.match(rec, /f\.dismissed_at is not null/);
  assert.match(rec, /f\.revisited_at > now\(\) - interval '14 days'/);

  // Execute is authenticated-only.
  assert.match(
    normalized,
    /revoke all on function public\.get_rediscovery_feed\(text, integer, integer\) from public, anon, authenticated, service_role/,
  );
  assert.match(
    normalized,
    /revoke all on function public\.recommend_related_resources\(uuid, text, text, smallint, integer\) from public, anon, authenticated, service_role/,
  );
  assert.match(
    normalized,
    /grant execute on function public\.get_rediscovery_feed\(text, integer, integer\) to authenticated/,
  );
  assert.match(
    normalized,
    /grant execute on function public\.recommend_related_resources\(uuid, text, text, smallint, integer\) to authenticated/,
  );
  assert.equal(/grant execute on function public\.\w+\([^)]*\) to anon/.test(normalized), false);
});
