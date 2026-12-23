// MindVault Phase 9 corrective behavior tests
// ---------------------------------------------------------------------------
// These tests exercise real component-independent share-target scheduling and
// the library server actions with mocked Next.js/Supabase/worker boundaries.
// They do not replace live database, provider, extraction or PWA checks.

import assert from "node:assert/strict";
import test, { mock } from "node:test";

import { scheduleShareTargetAutoSave } from "../src/features/library/share-target-auto-save.ts";

const USER_ID = "11111111-1111-4111-8111-111111111111";
const OTHER_USER_ID = "22222222-2222-4222-8222-222222222222";
const RESOURCE_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OTHER_RESOURCE_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

const mockState = {
  supabase: null,
  after: [],
  embeddingCalls: [],
  enrichmentCalls: [],
  thumbnailCalls: [],
  revalidated: [],
};

mock.module("next/cache", {
  exports: {
    revalidatePath: (...args) => {
      mockState.revalidated.push(args);
    },
  },
});

mock.module("next/server", {
  exports: {
    after: (callback) => {
      mockState.after.push(callback);
    },
  },
});

mock.module("@/lib/supabase/server", {
  exports: {
    createClient: async () => mockState.supabase,
  },
});

mock.module("@/lib/embeddings/embedding-worker", {
  exports: {
    processEmbeddingJobsForUser: async (userId, options) => {
      mockState.embeddingCalls.push({ userId, options });
      return {};
    },
  },
});

mock.module("@/lib/enrichment/enrichment-worker", {
  exports: {
    processEnrichmentJobsForUser: async (userId, options) => {
      mockState.enrichmentCalls.push({ userId, options });
      return {};
    },
  },
});

mock.module("@/lib/thumbnails/thumbnail-worker", {
  exports: {
    processThumbnailJobsForUser: async (userId, options) => {
      mockState.thumbnailCalls.push({ userId, options });
      return {};
    },
  },
});

mock.module("@/features/library/queries", {
  exports: {
    listResources: async () => ({ resources: [], total: 0 }),
  },
});

const actions = await import("../src/features/library/actions.ts");

function resetMockState() {
  mockState.supabase = null;
  mockState.after.length = 0;
  mockState.embeddingCalls.length = 0;
  mockState.enrichmentCalls.length = 0;
  mockState.thumbnailCalls.length = 0;
  mockState.revalidated.length = 0;
}

function createFakeTimers() {
  let nextId = 1;
  const pending = new Map();
  return {
    setTimeout(handler, timeout) {
      const id = nextId++;
      pending.set(id, { handler, timeout });
      return id;
    },
    clearTimeout(id) {
      pending.delete(id);
    },
    runAll() {
      const entries = [...pending.entries()];
      pending.clear();
      for (const [, entry] of entries) {
        entry.handler();
      }
    },
    pendingCount() {
      return pending.size;
    },
  };
}

function createFakeSupabase({ userId = USER_ID, rows = {}, hooks = {} } = {}) {
  const tables = new Map();
  for (const [name, list] of Object.entries(rows)) {
    tables.set(
      name,
      list.map((row) => ({ ...row })),
    );
  }
  const state = { rpcCalls: [] };
  let resourceCounter = 0;
  let tagCounter = 0;

  const getTable = (name) => {
    if (!tables.has(name)) tables.set(name, []);
    return tables.get(name);
  };

  class Query {
    constructor(table) {
      this.table = table;
      this.action = null;
      this.columns = null;
      this.payload = null;
      this.filters = [];
      this.limitCount = null;
      this.mode = null;
    }

    select(columns) {
      if (!this.action) this.action = "select";
      this.columns = columns;
      return this;
    }

    insert(payload) {
      this.action = "insert";
      this.payload = payload;
      return this;
    }

    update(payload) {
      this.action = "update";
      this.payload = payload;
      return this;
    }

    delete() {
      this.action = "delete";
      return this;
    }

    eq(column, value) {
      this.filters.push({ column, operator: "eq", value });
      return this;
    }

    in(column, values) {
      this.filters.push({ column, operator: "in", values });
      return this;
    }

    limit(count) {
      this.limitCount = count;
      return this;
    }

    maybeSingle() {
      this.mode = "maybeSingle";
      return this.execute();
    }

    single() {
      this.mode = "single";
      return this.execute();
    }

    then(resolve, reject) {
      return this.execute().then(resolve, reject);
    }

    matches(row) {
      return this.filters.every((filter) =>
        filter.operator === "eq"
          ? row[filter.column] === filter.value
          : filter.values.includes(row[filter.column]),
      );
    }

    async execute() {
      if (hooks.beforeQuery) await hooks.beforeQuery(this);
      const table = getTable(this.table);

      if (this.action === "select") {
        let matched = table.filter((row) => this.matches(row));
        if (this.limitCount != null) matched = matched.slice(0, this.limitCount);
        if (this.mode === "maybeSingle") {
          return { data: matched[0] ? { ...matched[0] } : null, error: null };
        }
        if (this.mode === "single") {
          if (matched.length !== 1) {
            return { data: null, error: { code: "PGRST116", message: "expected one row" } };
          }
          return { data: { ...matched[0] }, error: null };
        }
        return { data: matched.map((row) => ({ ...row })), error: null };
      }

      if (this.action === "insert") {
        const incoming = Array.isArray(this.payload) ? this.payload : [this.payload];
        const inserted = [];
        for (const raw of incoming) {
          const row = { ...raw };
          if (this.table === "resources") {
            if (row.id == null) row.id = `resource-${++resourceCounter}`;
            const duplicate = table.some(
              (existing) =>
                existing.user_id === row.user_id &&
                row.normalized_url != null &&
                existing.normalized_url === row.normalized_url,
            );
            if (duplicate) {
              return {
                data: null,
                error: {
                  code: "23505",
                  message:
                    'duplicate key value violates unique constraint "resources_user_normalized_url_uidx"',
                },
              };
            }
          }
          if (row.id == null && this.table === "tags") row.id = `tag-${++tagCounter}`;
          table.push(row);
          inserted.push(row);
        }
        if (this.columns) {
          if (this.mode === "single") {
            return {
              data: inserted.length === 1 ? { ...inserted[0] } : null,
              error: inserted.length === 1 ? null : { message: "expected one row" },
            };
          }
          return { data: inserted.map((row) => ({ ...row })), error: null };
        }
        return { data: null, error: null };
      }

      if (this.action === "update") {
        const updated = [];
        for (const row of table) {
          if (!this.matches(row)) continue;
          Object.assign(row, this.payload);
          updated.push(row);
        }
        if (this.columns) {
          if (this.mode === "maybeSingle") {
            return { data: updated[0] ? { ...updated[0] } : null, error: null };
          }
          return { data: updated.map((row) => ({ ...row })), error: null };
        }
        return { data: null, error: null };
      }

      if (this.action === "delete") {
        const remaining = table.filter((row) => !this.matches(row));
        tables.set(this.table, remaining);
        return { data: null, error: null };
      }

      return { data: null, error: { message: `Unsupported action ${this.action}` } };
    }
  }

  return {
    client: {
      auth: {
        getClaims: async () => ({ data: { claims: { sub: userId } }, error: null }),
      },
      from: (table) => new Query(table),
      rpc: async (name) => {
        state.rpcCalls.push(name);
        return { data: null, error: null };
      },
    },
    rows: (table) => getTable(table),
    state,
  };
}

/* ------------------------------------------------- share-target scheduling */

test("share-target auto-save survives React StrictMode setup -> cleanup -> setup and fires once", () => {
  const timers = createFakeTimers();
  const state = { current: false };
  let saves = 0;

  const firstCleanup = scheduleShareTargetAutoSave(
    state,
    true,
    () => {
      saves += 1;
    },
    timers,
  );
  assert.equal(timers.pendingCount(), 1);

  // StrictMode immediately runs the effect cleanup before the timer fires.
  firstCleanup();
  assert.equal(timers.pendingCount(), 0);

  const secondCleanup = scheduleShareTargetAutoSave(
    state,
    true,
    () => {
      saves += 1;
    },
    timers,
  );
  assert.equal(timers.pendingCount(), 1);

  timers.runAll();
  assert.equal(saves, 1);
  assert.equal(state.current, true);

  // A later effect run after the attempt started cannot submit again.
  const thirdCleanup = scheduleShareTargetAutoSave(
    state,
    true,
    () => {
      saves += 1;
    },
    timers,
  );
  assert.equal(timers.pendingCount(), 0);
  timers.runAll();
  assert.equal(saves, 1);

  secondCleanup();
  thirdCleanup();
});

test("share-target auto-save replaces a pending timer when callback identity changes", () => {
  const timers = createFakeTimers();
  const state = { current: false };
  const calls = [];

  const firstCleanup = scheduleShareTargetAutoSave(state, true, () => calls.push("old"), timers);
  firstCleanup();

  const secondCleanup = scheduleShareTargetAutoSave(state, true, () => calls.push("new"), timers);
  secondCleanup();

  const thirdCleanup = scheduleShareTargetAutoSave(state, true, () => calls.push("newest"), timers);
  assert.equal(timers.pendingCount(), 1);

  timers.runAll();
  assert.deepEqual(calls, ["newest"]);
  assert.equal(state.current, true);
  thirdCleanup();
});

test("share-target auto-save does nothing without a URL", () => {
  const timers = createFakeTimers();
  const state = { current: false };
  let saves = 0;

  const cleanup = scheduleShareTargetAutoSave(
    state,
    false,
    () => {
      saves += 1;
    },
    timers,
  );
  assert.equal(timers.pendingCount(), 0);
  timers.runAll();
  assert.equal(saves, 0);
  assert.equal(state.current, false);
  cleanup();
});

/* ------------------------------------------------------ library actions */

test("updateResourceAction schedules both embedding and enrichment batches once", async () => {
  resetMockState();
  const fake = createFakeSupabase({
    rows: {
      resources: [
        {
          id: RESOURCE_ID,
          user_id: USER_ID,
          original_url: "https://example.com/article",
          normalized_url: "https://example.com/article",
          title: "Old title",
          description: null,
          resource_type: "article",
          status: "unread",
        },
      ],
      resource_collections: [],
      resource_tags: [],
    },
  });
  mockState.supabase = fake.client;

  const result = await actions.updateResourceAction({
    id: RESOURCE_ID,
    title: "Edited title",
    description: "Edited description",
    type: "article",
    status: "learning",
    favorite: true,
    collectionIds: [],
    tags: [],
  });

  assert.equal(result.ok, true);
  const row = fake.rows("resources")[0];
  assert.equal(row.title, "Edited title");
  assert.equal(row.description, "Edited description");
  assert.equal(row.status, "learning");
  assert.equal(row.is_favorite, true);
  for (const flag of [
    "title_locked",
    "description_locked",
    "type_locked",
    "tags_locked",
    "collections_locked",
  ]) {
    assert.equal(row[flag], true, `update locks ${flag}`);
  }

  assert.equal(mockState.after.length, 2, "one embedding and one enrichment batch are scheduled");
  await Promise.all(mockState.after.map((callback) => callback()));
  assert.deepEqual(mockState.embeddingCalls, [{ userId: USER_ID, options: { limit: 5 } }]);
  assert.deepEqual(mockState.enrichmentCalls, [{ userId: USER_ID, options: { limit: 3 } }]);
  assert.equal(mockState.revalidated.length, 1);
});

test("concurrent saves of the same URL create one resource and the loser returns the existing duplicate", async () => {
  resetMockState();
  const normalizedUrl = "https://example.com/article";
  let initialChecks = 0;
  let releaseChecks;
  const checkGate = new Promise((resolve) => {
    releaseChecks = resolve;
  });

  const fake = createFakeSupabase({
    rows: {
      resources: [
        {
          id: OTHER_RESOURCE_ID,
          user_id: OTHER_USER_ID,
          original_url: normalizedUrl,
          normalized_url: normalizedUrl,
          title: "Other user's copy",
          resource_type: "article",
          status: "unread",
        },
      ],
    },
    hooks: {
      beforeQuery: async (query) => {
        const isOurDuplicateCheck =
          query.table === "resources" &&
          query.action === "select" &&
          query.filters.some(
            (filter) =>
              filter.column === "user_id" && filter.operator === "eq" && filter.value === USER_ID,
          ) &&
          query.filters.some(
            (filter) =>
              filter.column === "normalized_url" &&
              filter.operator === "eq" &&
              filter.value === normalizedUrl,
          );
        if (!isOurDuplicateCheck) return;
        initialChecks += 1;
        if (initialChecks === 2) releaseChecks();
        if (initialChecks <= 2) await checkGate;
      },
    },
  });
  mockState.supabase = fake.client;

  const input = {
    url: normalizedUrl,
    title: "Concurrent save",
    captureSource: "share_target",
  };
  const results = await Promise.all([
    actions.saveResourceAction(input),
    actions.saveResourceAction(input),
  ]);

  const created = results.filter((result) => result.ok);
  const duplicates = results.filter((result) => !result.ok && result.code === "duplicate");
  assert.equal(created.length, 1);
  assert.equal(duplicates.length, 1);
  assert.ok(created[0].data?.id);
  assert.equal(duplicates[0].existing?.id, created[0].data.id);
  assert.notEqual(duplicates[0].existing?.id, OTHER_RESOURCE_ID);
  assert.equal(duplicates[0].existing?.url, normalizedUrl);

  const ownedRows = fake
    .rows("resources")
    .filter((row) => row.user_id === USER_ID && row.normalized_url === normalizedUrl);
  assert.equal(ownedRows.length, 1, "the fake unique index admits only one row for this user");

  // Only the successful save schedules background work (embeddings, enrichment, thumbnail).
  assert.equal(mockState.after.length, 3);
  await Promise.all(mockState.after.map((callback) => callback()));
  assert.equal(mockState.embeddingCalls.length, 1);
  assert.equal(mockState.enrichmentCalls.length, 1);
  assert.equal(mockState.thumbnailCalls.length, 1);
});
