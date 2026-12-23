// MindVault Phase 5 — keyword, semantic and hybrid search database tests
// ---------------------------------------------------------------------------
// Run with: npm test (runs every file in tests/) after applying ALL migrations
// to a DEDICATED TEST Supabase project (never production). Set:
//
//   TEST_SUPABASE_URL=https://<test-project>.supabase.co
//   TEST_SUPABASE_PUBLISHABLE_KEY=sb_publishable_...
//   TEST_SUPABASE_SECRET_KEY=sb_secret_...
//
// The test project must have the Phase 5 migration
// (20261222012000_phase5_search_embeddings.sql) applied, including pgvector.
// Tests create temporary @example.test users and delete them at the end.
// No real provider keys or network calls are used: deterministic fake vectors
// are stored through the service-role-only worker RPCs. Without the variables
// every test is skipped.

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createClient } from "@supabase/supabase-js";

const url = process.env.TEST_SUPABASE_URL;
const publishableKey = process.env.TEST_SUPABASE_PUBLISHABLE_KEY;
const secretKey = process.env.TEST_SUPABASE_SECRET_KEY;
const enabled = Boolean(url && publishableKey && secretKey);
const skip = enabled
  ? false
  : "Set TEST_SUPABASE_URL, TEST_SUPABASE_PUBLISHABLE_KEY and TEST_SUPABASE_SECRET_KEY to run Phase 5 search tests.";

const PROVIDER = "google_gemini";
const MODEL_ACTIVE = "gemini-embedding-001";
const VERSION = 1;

function anonClient() {
  return createClient(url, publishableKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}

function adminClient() {
  return createClient(url, secretKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}

function uniqueEmail(prefix) {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@example.test`;
}

const PASSWORD = "test-password-123";
const createdUserIds = [];

async function registerUser(prefix, displayName) {
  const email = uniqueEmail(prefix);
  const client = anonClient();
  const admin = adminClient();

  const { data, error } = await client.auth.signUp({
    email,
    password: PASSWORD,
    options: { data: { display_name: displayName } },
  });
  assert.equal(error, null, `signUp failed: ${error?.message}`);
  assert.ok(data.user?.id, "signUp must return a user");
  createdUserIds.push(data.user.id);

  let session = data.session;
  if (!session) {
    const { error: confirmError } = await admin.auth.admin.updateUserById(data.user.id, {
      email_confirm: true,
    });
    assert.equal(confirmError, null, `admin confirm failed: ${confirmError?.message}`);
    const signIn = await client.auth.signInWithPassword({ email, password: PASSWORD });
    assert.equal(signIn.error, null, `signIn after confirm failed: ${signIn.error?.message}`);
    session = signIn.data.session;
  }

  assert.ok(session, "a session must exist after registration");
  return { email, userId: data.user.id, client };
}

after(async () => {
  if (!enabled) return;
  const admin = adminClient();
  for (const id of createdUserIds) {
    await admin.auth.admin.deleteUser(id);
  }
});

function basisVector(index) {
  const values = Array.from({ length: 768 }, (_, position) => (position === index ? 1 : 0));
  return `[${values.join(",")}]`;
}

async function insertResource(client, userId, values) {
  const { data, error } = await client
    .from("resources")
    .insert({
      user_id: userId,
      original_url: values.url,
      normalized_url: values.url,
      title: values.title,
      description: values.description ?? null,
      resource_type: values.type ?? "article",
      platform: values.platform ?? "website",
      status: values.status ?? "unread",
      is_favorite: values.favorite ?? false,
      ...(values.savedAt ? { saved_at: values.savedAt } : {}),
    })
    .select("id")
    .single();
  assert.equal(error, null, `resource insert failed: ${error?.message}`);
  return data.id;
}

/**
 * Claims and completes queued embedding jobs for one test user with fake
 * vectors. Uses only the service-role worker RPCs (tables stay locked).
 */
async function completeQueuedEmbeddings(userId, vectorsByResourceId, model = MODEL_ACTIVE) {
  const admin = adminClient();
  const claimed = await admin.rpc("claim_embedding_jobs", {
    p_worker_id: "phase5-test-worker",
    p_limit: 10,
    p_user_id: userId,
  });
  assert.equal(claimed.error, null, `claim failed: ${claimed.error?.message}`);
  const jobs = Array.isArray(claimed.data) ? claimed.data : [];
  for (const job of jobs) {
    if (job.model !== model) continue;
    const vector = vectorsByResourceId[job.resource_id] ?? basisVector(767);
    const completed = await admin.rpc("complete_embedding_job", {
      p_job_id: job.job_id,
      p_lock_token: job.lock_token,
      p_embedding: vector,
    });
    assert.equal(completed.error, null, `complete failed: ${completed.error?.message}`);
    assert.equal(completed.data, "completed");
  }
  return jobs;
}

async function keywordSearch(client, query, overrides = {}) {
  const { data, error } = await client.rpc("search_resources_keyword", {
    p_query: query,
    p_type: overrides.type ?? null,
    p_collection_id: overrides.collectionId ?? null,
    p_tag_id: overrides.tagId ?? null,
    p_favorites_only: overrides.favoritesOnly ?? false,
    p_status: overrides.status ?? "all",
    p_saved_from: overrides.savedFrom ?? null,
    p_saved_to: overrides.savedTo ?? null,
    p_sort: overrides.sort ?? "relevance",
    p_limit: overrides.limit ?? 24,
    p_offset: overrides.offset ?? 0,
  });
  assert.equal(error, null, `keyword search failed: ${error?.message}`);
  return data ?? [];
}

async function semanticSearch(client, queryVector, overrides = {}) {
  const { data, error } = await client.rpc("search_resources_semantic", {
    p_query_embedding: queryVector,
    p_provider: PROVIDER,
    p_model: overrides.model ?? MODEL_ACTIVE,
    p_embedding_version: overrides.version ?? VERSION,
    p_type: overrides.type ?? null,
    p_collection_id: overrides.collectionId ?? null,
    p_tag_id: overrides.tagId ?? null,
    p_favorites_only: overrides.favoritesOnly ?? false,
    p_status: overrides.status ?? "all",
    p_saved_from: overrides.savedFrom ?? null,
    p_saved_to: overrides.savedTo ?? null,
    p_sort: overrides.sort ?? "relevance",
    p_limit: overrides.limit ?? 24,
    p_offset: overrides.offset ?? 0,
  });
  assert.equal(error, null, `semantic search failed: ${error?.message}`);
  return data ?? [];
}

async function hybridSearch(client, query, queryVector, overrides = {}) {
  const { data, error } = await client.rpc("search_resources_hybrid", {
    p_query: query,
    p_query_embedding: queryVector,
    p_provider: PROVIDER,
    p_model: overrides.model ?? MODEL_ACTIVE,
    p_embedding_version: overrides.version ?? VERSION,
    p_type: overrides.type ?? null,
    p_collection_id: overrides.collectionId ?? null,
    p_tag_id: overrides.tagId ?? null,
    p_favorites_only: overrides.favoritesOnly ?? false,
    p_status: overrides.status ?? "all",
    p_saved_from: overrides.savedFrom ?? null,
    p_saved_to: overrides.savedTo ?? null,
    p_sort: overrides.sort ?? "relevance",
    p_limit: overrides.limit ?? 24,
    p_offset: overrides.offset ?? 0,
  });
  assert.equal(error, null, `hybrid search failed: ${error?.message}`);
  return data ?? [];
}

test(
  "keyword search covers metadata, filters, dates and safe empty/malformed queries",
  { skip },
  async () => {
    const alice = await registerUser("p5-kw-a", "Keyword Alice");
    const bob = await registerUser("p5-kw-b", "Keyword Bob");

    const { data: collection, error: collectionError } = await alice.client
      .from("collections")
      .insert({ user_id: alice.userId, name: "Frontend Engineering" })
      .select("id")
      .single();
    assert.equal(collectionError, null);

    const { data: tag, error: tagError } = await alice.client
      .from("tags")
      .insert({ user_id: alice.userId, name: "react" })
      .select("id")
      .single();
    assert.equal(tagError, null);

    const reactId = await insertResource(alice.client, alice.userId, {
      url: "https://example.test/react-hooks",
      title: "React Hooks Guide",
      description: "State and effects for modern components",
      type: "article",
      savedAt: "2026-01-10T12:00:00.000Z",
    });
    const pastaId = await insertResource(alice.client, alice.userId, {
      url: "https://example.test/pasta",
      title: "Cooking Pasta",
      description: "Boil water and add salt",
      type: "video",
      favorite: true,
      savedAt: "2026-02-10T12:00:00.000Z",
    });
    const archivedId = await insertResource(alice.client, alice.userId, {
      url: "https://example.test/archived-react",
      title: "Archived React Notes",
      status: "archived",
      savedAt: "2026-03-10T12:00:00.000Z",
    });
    const bobId = await insertResource(bob.client, bob.userId, {
      url: "https://example.test/bob-react",
      title: "Bob React Private Notes",
    });

    const linkCollection = await alice.client.from("resource_collections").insert({
      user_id: alice.userId,
      resource_id: reactId,
      collection_id: collection.id,
    });
    assert.equal(linkCollection.error, null);
    const linkTag = await alice.client.from("resource_tags").insert({
      user_id: alice.userId,
      resource_id: reactId,
      tag_id: tag.id,
    });
    assert.equal(linkTag.error, null);

    // Multi-word prefix matching and ranking.
    const reactRows = await keywordSearch(alice.client, "react hook");
    assert.deepEqual(
      reactRows.map((row) => row.resource_id),
      [reactId],
      "archived and other users' resources are excluded",
    );
    assert.equal(Number(reactRows[0].total_count), 1);
    assert.ok(reactRows[0].score > 0);
    assert.deepEqual(Object.keys(reactRows[0]).sort(), ["resource_id", "score", "total_count"]);

    // Collection name and tag name are searchable.
    const collectionRows = await keywordSearch(alice.client, "frontend");
    assert.deepEqual(
      collectionRows.map((row) => row.resource_id),
      [reactId],
    );
    const tagRows = await keywordSearch(alice.client, "react");
    assert.deepEqual(
      tagRows.map((row) => row.resource_id),
      [reactId],
    );

    // Filters.
    const videoRows = await keywordSearch(alice.client, "pasta", { type: "video" });
    assert.deepEqual(
      videoRows.map((row) => row.resource_id),
      [pastaId],
    );
    assert.equal((await keywordSearch(alice.client, "pasta", { type: "article" })).length, 0);

    const collectionFiltered = await keywordSearch(alice.client, "react", {
      collectionId: collection.id,
    });
    assert.deepEqual(
      collectionFiltered.map((row) => row.resource_id),
      [reactId],
    );
    const tagFiltered = await keywordSearch(alice.client, "react", { tagId: tag.id });
    assert.deepEqual(
      tagFiltered.map((row) => row.resource_id),
      [reactId],
    );

    const favoriteRows = await keywordSearch(alice.client, "pasta", { favoritesOnly: true });
    assert.deepEqual(
      favoriteRows.map((row) => row.resource_id),
      [pastaId],
    );
    assert.equal((await keywordSearch(alice.client, "react", { favoritesOnly: true })).length, 0);

    const archivedRows = await keywordSearch(alice.client, "react", { status: "archived" });
    assert.deepEqual(
      archivedRows.map((row) => row.resource_id),
      [archivedId],
    );
    assert.equal(
      (await keywordSearch(alice.client, "react")).some((row) => row.resource_id === archivedId),
      false,
    );

    // Date saved range (inclusive start, exclusive next-day end supplied by app).
    const dateRows = await keywordSearch(alice.client, "pasta", {
      savedFrom: "2026-02-10T00:00:00.000Z",
      savedTo: "2026-02-11T00:00:00.000Z",
    });
    assert.deepEqual(
      dateRows.map((row) => row.resource_id),
      [pastaId],
    );
    assert.equal(
      (
        await keywordSearch(alice.client, "pasta", {
          savedFrom: "2026-02-11T00:00:00.000Z",
        })
      ).length,
      0,
    );

    // Sorting.
    const sorted = await keywordSearch(alice.client, "react", {
      status: "all",
      sort: "oldest",
    });
    assert.deepEqual(
      sorted.map((row) => row.resource_id),
      [reactId],
    );

    // Safe empty / malformed / punctuation queries.
    for (const query of ["", "   ", "!!!", "'; drop table public.resources; --", "()&|!:"]) {
      const rows = await keywordSearch(alice.client, query);
      assert.ok(Array.isArray(rows), `query should not raise: ${query}`);
    }

    // Bob only sees his own resource.
    const bobRows = await keywordSearch(bob.client, "react");
    assert.deepEqual(
      bobRows.map((row) => row.resource_id),
      [bobId],
    );
    assert.equal(
      bobRows.some((row) => row.resource_id === reactId),
      false,
    );
  },
);

test(
  "semantic and hybrid search rank ready embeddings, deduplicate and degrade safely",
  { skip },
  async () => {
    const alice = await registerUser("p5-sem-a", "Semantic Alice");
    const bob = await registerUser("p5-sem-b", "Semantic Bob");

    const reactId = await insertResource(alice.client, alice.userId, {
      url: "https://example.test/sem-react",
      title: "React Hooks Guide",
      description: "State and effects",
    });
    const pastaId = await insertResource(alice.client, alice.userId, {
      url: "https://example.test/sem-pasta",
      title: "Cooking Pasta",
      description: "Boil water",
    });
    const bobId = await insertResource(bob.client, bob.userId, {
      url: "https://example.test/sem-bob",
      title: "React Hooks Guide",
      description: "Same words, other account",
    });

    await completeQueuedEmbeddings(alice.userId, {
      [reactId]: basisVector(0),
      [pastaId]: basisVector(1),
    });
    await completeQueuedEmbeddings(bob.userId, {
      [bobId]: basisVector(0),
    });

    // Status reflects ready embeddings for the caller only.
    const aliceStatus = await alice.client.rpc("get_my_embedding_status", {
      p_provider: PROVIDER,
      p_model: MODEL_ACTIVE,
      p_embedding_version: VERSION,
    });
    assert.equal(aliceStatus.error, null);
    assert.equal(Number(aliceStatus.data[0].total_count), 2);
    assert.equal(Number(aliceStatus.data[0].ready_count), 2);
    assert.equal(Number(aliceStatus.data[0].failed_count), 0);

    // Semantic search orders by cosine similarity and is scoped to the caller.
    const semanticRows = await semanticSearch(alice.client, basisVector(0));
    assert.deepEqual(
      semanticRows.map((row) => row.resource_id),
      [reactId, pastaId],
    );
    assert.ok(semanticRows[0].score > semanticRows[1].score);
    assert.equal(
      semanticRows.some((row) => row.resource_id === bobId),
      false,
    );

    // Wrong model/version yields no semantic results.
    const wrongModel = await semanticSearch(alice.client, basisVector(0), {
      model: "not-the-active-model",
    });
    assert.equal(wrongModel.length, 0);

    // Invalid vector text degrades to an empty result, not an error.
    const invalidVector = await semanticSearch(alice.client, "not-a-vector");
    assert.equal(invalidVector.length, 0);

    // Hybrid fuses keyword and semantic candidates and deduplicates by id.
    const hybridRows = await hybridSearch(alice.client, "react", basisVector(0));
    const hybridIds = hybridRows.map((row) => row.resource_id);
    assert.equal(hybridIds[0], reactId, "keyword + semantic match ranks first");
    assert.equal(new Set(hybridIds).size, hybridIds.length, "no duplicate resources");
    assert.ok(hybridIds.includes(pastaId), "semantic-only candidate is included");
    assert.equal(hybridIds.includes(bobId), false);
    assert.equal(Number(hybridRows[0].total_count), hybridIds.length);

    // Hybrid without a query embedding degrades to keyword-only candidates.
    const keywordOnly = await hybridSearch(alice.client, "react", null);
    assert.deepEqual(
      keywordOnly.map((row) => row.resource_id),
      [reactId],
    );

    // Editing metadata re-queues one job; unrelated status edits do not.
    const statusBefore = await alice.client.rpc("get_my_embedding_status", {
      p_provider: PROVIDER,
      p_model: MODEL_ACTIVE,
      p_embedding_version: VERSION,
    });
    assert.equal(Number(statusBefore.data[0].queued_jobs), 0);

    const statusUpdate = await alice.client
      .from("resources")
      .update({ status: "learning", is_favorite: true })
      .eq("id", reactId)
      .select("id")
      .single();
    assert.equal(statusUpdate.error, null);
    const statusAfterUnrelated = await alice.client.rpc("get_my_embedding_status", {
      p_provider: PROVIDER,
      p_model: MODEL_ACTIVE,
      p_embedding_version: VERSION,
    });
    assert.equal(Number(statusAfterUnrelated.data[0].queued_jobs), 0);
    assert.equal(Number(statusAfterUnrelated.data[0].ready_count), 2);

    const edit = await alice.client
      .from("resources")
      .update({ title: "React Hooks and Effects Guide" })
      .eq("id", reactId)
      .select("id")
      .single();
    assert.equal(edit.error, null);
    const statusAfterEdit = await alice.client.rpc("get_my_embedding_status", {
      p_provider: PROVIDER,
      p_model: MODEL_ACTIVE,
      p_embedding_version: VERSION,
    });
    assert.equal(Number(statusAfterEdit.data[0].queued_jobs), 1);
    assert.equal(Number(statusAfterEdit.data[0].pending_count), 1);
    assert.equal(Number(statusAfterEdit.data[0].ready_count), 1);

    // Retry action is a no-op when nothing failed.
    const retried = await alice.client.rpc("retry_failed_embedding_jobs_for_me", {
      p_provider: PROVIDER,
      p_model: MODEL_ACTIVE,
      p_embedding_version: VERSION,
    });
    assert.equal(retried.error, null);
    assert.equal(Number(retried.data), 0);
  },
);

test("embedding tables and worker RPCs are inaccessible to browser roles", { skip }, async () => {
  const alice = await registerUser("p5-sec-a", "Security Alice");
  const resourceId = await insertResource(alice.client, alice.userId, {
    url: "https://example.test/sec-resource",
    title: "Private searchable resource",
    description: "Private description",
  });

  // Embedding/search-index/job tables have no API grants.
  for (const table of ["resource_search_index", "resource_embeddings", "embedding_jobs"]) {
    const authSelect = await alice.client.from(table).select("*").limit(1);
    assert.ok(authSelect.error, `authenticated select on ${table} must be rejected`);
    const anonSelect = await anonClient().from(table).select("*").limit(1);
    assert.ok(anonSelect.error, `anon select on ${table} must be rejected`);
  }

  // Anon cannot call search/status RPCs.
  const anonSearch = await anonClient().rpc("search_resources_keyword", { p_query: "private" });
  assert.ok(anonSearch.error, "anon search must be rejected");
  const anonStatus = await anonClient().rpc("get_my_embedding_status", {
    p_provider: PROVIDER,
    p_model: MODEL_ACTIVE,
    p_embedding_version: VERSION,
  });
  assert.ok(anonStatus.error, "anon embedding status must be rejected");

  // Authenticated users cannot call worker RPCs.
  const authClaim = await alice.client.rpc("claim_embedding_jobs", {
    p_worker_id: "spoofed-worker",
    p_limit: 5,
    p_user_id: alice.userId,
  });
  assert.ok(authClaim.error, "authenticated claim must be rejected");
  const authComplete = await alice.client.rpc("complete_embedding_job", {
    p_job_id: "00000000-0000-4000-8000-000000000000",
    p_lock_token: "00000000-0000-4000-8000-000000000000",
    p_embedding: basisVector(0),
  });
  assert.ok(authComplete.error, "authenticated complete must be rejected");
  const authFail = await alice.client.rpc("fail_embedding_job", {
    p_job_id: "00000000-0000-4000-8000-000000000000",
    p_lock_token: "00000000-0000-4000-8000-000000000000",
    p_error_code: "unknown_error",
  });
  assert.ok(authFail.error, "authenticated fail must be rejected");
  const authEnqueue = await alice.client.rpc("enqueue_embedding_jobs_for_model", {
    p_provider: PROVIDER,
    p_model: MODEL_ACTIVE,
    p_embedding_version: VERSION,
    p_dimensions: 768,
  });
  assert.ok(authEnqueue.error, "authenticated enqueue must be rejected");

  // A malformed worker completion cannot bypass the lock token.
  const admin = adminClient();
  const claimed = await admin.rpc("claim_embedding_jobs", {
    p_worker_id: "phase5-security-test",
    p_limit: 1,
    p_user_id: alice.userId,
  });
  assert.equal(claimed.error, null);
  const job = claimed.data?.[0];
  assert.ok(job, "inserting a resource must queue an embedding job");
  assert.equal(job.resource_id, resourceId);
  const wrongToken = await admin.rpc("complete_embedding_job", {
    p_job_id: job.job_id,
    p_lock_token: "00000000-0000-4000-8000-000000000000",
    p_embedding: basisVector(0),
  });
  assert.equal(wrongToken.error, null);
  assert.equal(wrongToken.data, "ignored");

  // Status RPC never returns vectors, text or job payloads.
  const status = await alice.client.rpc("get_my_embedding_status", {
    p_provider: PROVIDER,
    p_model: MODEL_ACTIVE,
    p_embedding_version: VERSION,
  });
  assert.equal(status.error, null);
  assert.deepEqual(Object.keys(status.data[0]).sort(), [
    "failed_count",
    "failed_jobs",
    "last_failure_code",
    "pending_count",
    "queued_jobs",
    "ready_count",
    "running_jobs",
    "total_count",
  ]);
  assert.equal(JSON.stringify(status.data).includes("Private description"), false);
});
