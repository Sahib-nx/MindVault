// MindVault Phase 11 behavior tests
// ---------------------------------------------------------------------------
// Exercises the rediscovery/recommendation server actions with mocked
// Next.js/Supabase/query boundaries. It does not replace live database,
// browser, migration or provider checks.

import assert from "node:assert/strict";
import test, { mock } from "node:test";

const USER_ID = "11111111-1111-4111-8111-111111111111";
const RESOURCE_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

const mockState = {
  supabase: null,
  revalidated: [],
  loadMoreCalls: [],
  loadMoreResult: null,
  loadMoreError: null,
  relatedCalls: [],
  relatedResult: null,
  relatedError: null,
};

mock.module("next/cache", {
  exports: {
    revalidatePath: (...args) => {
      mockState.revalidated.push(args);
    },
  },
});

mock.module("@/lib/supabase/server", {
  exports: {
    createClient: async () => {
      if (!mockState.supabase) throw new Error("supabase unavailable");
      return mockState.supabase;
    },
  },
});

mock.module("@/features/rediscover/queries", {
  exports: {
    loadMoreRediscovery: async (input) => {
      mockState.loadMoreCalls.push(input);
      if (mockState.loadMoreError) throw mockState.loadMoreError;
      return mockState.loadMoreResult;
    },
  },
});

mock.module("@/features/recommendations/queries", {
  exports: {
    getRelatedResources: async (resourceId, limit) => {
      mockState.relatedCalls.push({ resourceId, limit });
      if (mockState.relatedError) throw mockState.relatedError;
      return mockState.relatedResult;
    },
  },
});

const rediscoverActions = await import("../src/features/rediscover/actions.ts");
const recommendationActions = await import("../src/features/recommendations/actions.ts");

function resetMockState() {
  mockState.supabase = null;
  mockState.revalidated.length = 0;
  mockState.loadMoreCalls.length = 0;
  mockState.loadMoreResult = null;
  mockState.loadMoreError = null;
  mockState.relatedCalls.length = 0;
  mockState.relatedResult = null;
  mockState.relatedError = null;
}

function createFeedbackSupabase({
  userId = USER_ID,
  claimsError = null,
  result = { data: { resource_id: RESOURCE_ID }, error: null },
} = {}) {
  const calls = { tables: [], upserts: [], onConflict: [], selects: [], getClaims: 0 };
  const client = {
    auth: {
      getClaims: async () => {
        calls.getClaims += 1;
        return { data: { claims: userId ? { sub: userId } : {} }, error: claimsError };
      },
    },
    from(table) {
      calls.tables.push(table);
      return {
        upsert(payload, options) {
          calls.upserts.push(payload);
          calls.onConflict.push(options?.onConflict);
          return {
            select(columns) {
              calls.selects.push(columns);
              return { maybeSingle: async () => result };
            },
          };
        },
        update() {
          throw new Error("underlying resource mutation is not allowed");
        },
        delete() {
          throw new Error("underlying resource deletion is not allowed");
        },
        insert() {
          throw new Error("unexpected insert");
        },
      };
    },
  };
  return { client, calls };
}

test("dismiss action persists only a user-scoped feedback row and never touches resources", async () => {
  resetMockState();
  const fake = createFeedbackSupabase();
  mockState.supabase = fake.client;

  const before = Date.now();
  const result = await rediscoverActions.dismissRecommendationAction({ resourceId: RESOURCE_ID });
  assert.deepEqual(result, { ok: true, data: null });
  assert.equal(fake.calls.getClaims, 1);
  assert.deepEqual(fake.calls.tables, ["resource_feedback"]);
  assert.equal(fake.calls.upserts.length, 1);
  const payload = fake.calls.upserts[0];
  assert.equal(payload.user_id, USER_ID);
  assert.equal(payload.resource_id, RESOURCE_ID);
  assert.equal(payload.revisited_at, undefined);
  assert.equal(typeof payload.dismissed_at, "string");
  assert.ok(Date.parse(payload.dismissed_at) >= before - 1000);
  assert.deepEqual(fake.calls.onConflict, ["user_id,resource_id"]);
  assert.deepEqual(fake.calls.selects, ["resource_id"]);
  assert.deepEqual(mockState.revalidated, [["/", "layout"]]);
});

test("revisited action records explicit feedback rather than a detail view", async () => {
  resetMockState();
  const fake = createFeedbackSupabase();
  mockState.supabase = fake.client;

  const result = await rediscoverActions.markResourceRevisitedAction({ resourceId: RESOURCE_ID });
  assert.deepEqual(result, { ok: true, data: null });
  assert.deepEqual(fake.calls.tables, ["resource_feedback"]);
  const payload = fake.calls.upserts[0];
  assert.equal(payload.user_id, USER_ID);
  assert.equal(payload.resource_id, RESOURCE_ID);
  assert.equal(payload.dismissed_at, undefined);
  assert.equal(typeof payload.revisited_at, "string");
  assert.ok(!Number.isNaN(Date.parse(payload.revisited_at)));
  assert.deepEqual(fake.calls.onConflict, ["user_id,resource_id"]);
  assert.deepEqual(mockState.revalidated, [["/", "layout"]]);
});

test("feedback actions reject invalid ids, missing sessions and map database failures safely", async () => {
  resetMockState();
  const invalid = await rediscoverActions.dismissRecommendationAction({ resourceId: "not-a-uuid" });
  assert.equal(invalid.ok, false);
  assert.equal(invalid.code, "invalid");
  assert.equal(mockState.supabase, null);

  resetMockState();
  const signedOut = createFeedbackSupabase({ userId: null });
  mockState.supabase = signedOut.client;
  const authResult = await rediscoverActions.markResourceRevisitedAction({
    resourceId: RESOURCE_ID,
  });
  assert.equal(authResult.ok, false);
  assert.equal(authResult.code, "auth");
  assert.deepEqual(signedOut.calls.tables, []);

  resetMockState();
  const noClient = await rediscoverActions.dismissRecommendationAction({ resourceId: RESOURCE_ID });
  assert.equal(noClient.ok, false);
  assert.equal(noClient.code, "auth");

  const cases = [
    [{ code: "42P01", message: "relation does not exist" }, "storage_not_ready"],
    [{ code: "PGRST205", message: "could not find table" }, "storage_not_ready"],
    [{ code: "42883", message: "function does not exist" }, "storage_not_ready"],
    [{ code: "23503", message: "foreign key violation" }, "not_found"],
    [{ code: "42501", message: "row-level security policy" }, "forbidden"],
    [{ code: "XX000", message: "raw database secret detail" }, "database_error"],
  ];
  for (const [error, expectedCode] of cases) {
    resetMockState();
    const fake = createFeedbackSupabase({ result: { data: null, error } });
    mockState.supabase = fake.client;
    const result = await rediscoverActions.dismissRecommendationAction({
      resourceId: RESOURCE_ID,
    });
    assert.equal(result.ok, false);
    assert.equal(result.code, expectedCode, `${error.code} maps to ${expectedCode}`);
    assert.equal(result.error.includes("raw database secret detail"), false);
    assert.equal(mockState.revalidated.length, 0);
  }

  resetMockState();
  const missingRow = createFeedbackSupabase({ result: { data: null, error: null } });
  mockState.supabase = missingRow.client;
  const notFound = await rediscoverActions.dismissRecommendationAction({
    resourceId: RESOURCE_ID,
  });
  assert.equal(notFound.ok, false);
  assert.equal(notFound.code, "not_found");
});

test("load more action validates input, requires a session and delegates bounded pagination", async () => {
  resetMockState();
  const invalid = await rediscoverActions.loadMoreRediscoveryAction({
    section: "not-a-section",
    offset: 0,
  });
  assert.equal(invalid.ok, false);
  assert.equal(invalid.code, "invalid");
  assert.equal(mockState.supabase, null);

  resetMockState();
  const signedOut = createFeedbackSupabase({ userId: null });
  mockState.supabase = signedOut.client;
  const authResult = await rediscoverActions.loadMoreRediscoveryAction({
    section: "forgotten",
    offset: 6,
  });
  assert.equal(authResult.ok, false);
  assert.equal(authResult.code, "auth");
  assert.equal(mockState.loadMoreCalls.length, 0);

  resetMockState();
  const fake = createFeedbackSupabase();
  mockState.supabase = fake.client;
  mockState.loadMoreResult = {
    items: [],
    nextOffset: 12,
    hasMore: true,
    storageReady: true,
  };
  const success = await rediscoverActions.loadMoreRediscoveryAction({
    section: "important",
    offset: 6,
    limit: 6,
    excludeIds: [RESOURCE_ID],
  });
  assert.equal(success.ok, true);
  assert.deepEqual(success.data, mockState.loadMoreResult);
  assert.deepEqual(mockState.loadMoreCalls, [
    { section: "important", offset: 6, limit: 6, excludeIds: [RESOURCE_ID] },
  ]);

  resetMockState();
  const failing = createFeedbackSupabase();
  mockState.supabase = failing.client;
  mockState.loadMoreError = new Error("raw query failure");
  const failed = await rediscoverActions.loadMoreRediscoveryAction({
    section: "forgotten",
    offset: 0,
  });
  assert.equal(failed.ok, false);
  assert.equal(failed.code, "database_error");
  assert.equal(failed.error.includes("raw query failure"), false);
});

test("related resources action validates input, requires a session and returns bounded results", async () => {
  resetMockState();
  const invalid = await recommendationActions.loadRelatedResourcesAction({
    resourceId: "bad",
  });
  assert.equal(invalid.ok, false);
  assert.equal(invalid.code, "invalid");
  assert.equal(mockState.supabase, null);

  resetMockState();
  const signedOut = createFeedbackSupabase({ userId: null });
  mockState.supabase = signedOut.client;
  const authResult = await recommendationActions.loadRelatedResourcesAction({
    resourceId: RESOURCE_ID,
  });
  assert.equal(authResult.ok, false);
  assert.equal(authResult.code, "auth");
  assert.equal(mockState.relatedCalls.length, 0);

  resetMockState();
  const fake = createFeedbackSupabase();
  mockState.supabase = fake.client;
  mockState.relatedResult = { items: [], storageReady: true, usedEmbeddings: false };
  const defaultLimit = await recommendationActions.loadRelatedResourcesAction({
    resourceId: RESOURCE_ID,
  });
  assert.equal(defaultLimit.ok, true);
  assert.deepEqual(mockState.relatedCalls, [{ resourceId: RESOURCE_ID, limit: 4 }]);

  const customLimit = await recommendationActions.loadRelatedResourcesAction({
    resourceId: RESOURCE_ID,
    limit: 10,
  });
  assert.equal(customLimit.ok, true);
  assert.deepEqual(mockState.relatedCalls[1], { resourceId: RESOURCE_ID, limit: 10 });

  resetMockState();
  const failing = createFeedbackSupabase();
  mockState.supabase = failing.client;
  mockState.relatedError = new Error("raw recommendation failure");
  const failed = await recommendationActions.loadRelatedResourcesAction({
    resourceId: RESOURCE_ID,
  });
  assert.equal(failed.ok, false);
  assert.equal(failed.code, "database_error");
  assert.equal(failed.error.includes("raw recommendation failure"), false);
});
