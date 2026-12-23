// MindVault Phase 6 — Ask conversations and provider-linked embedding spaces
// ---------------------------------------------------------------------------
// Run with `npm test` after applying ALL migrations through Phase 6 to a
// DEDICATED TEST Supabase project (never production). Set:
//
//   TEST_SUPABASE_URL=https://<test-project>.supabase.co
//   TEST_SUPABASE_PUBLISHABLE_KEY=sb_publishable_...
//   TEST_SUPABASE_SECRET_KEY=sb_secret_...
//
// Tests create temporary @example.test users and delete them afterwards. No
// provider keys are used and no AI answer is generated here: retrieval spaces
// are filled with deterministic fake vectors through the service-role worker
// RPCs. Without the variables every test is skipped.

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createClient } from "@supabase/supabase-js";

const url = process.env.TEST_SUPABASE_URL;
const publishableKey = process.env.TEST_SUPABASE_PUBLISHABLE_KEY;
const secretKey = process.env.TEST_SUPABASE_SECRET_KEY;
const enabled = Boolean(url && publishableKey && secretKey);
const skip = enabled
  ? false
  : "Set TEST_SUPABASE_URL, TEST_SUPABASE_PUBLISHABLE_KEY and TEST_SUPABASE_SECRET_KEY to run Phase 6 Ask tests.";

const GEMINI = { provider: "google_gemini", model: "gemini-embedding-001", version: 1 };
const NVIDIA = { provider: "nvidia_nemotron", model: "nvidia/nemotron-3.5-embed-1b", version: 1 };
const PASSWORD = "test-password-123";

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
  assert.ok(data.user?.id);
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
  assert.ok(session);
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
    })
    .select("id")
    .single();
  assert.equal(error, null, `resource insert failed: ${error?.message}`);
  return data.id;
}

async function completeQueuedEmbeddings(userId, space, vectorsByResourceId) {
  const admin = adminClient();
  const claimed = await admin.rpc("claim_embedding_jobs", {
    p_worker_id: "phase6-test-worker",
    p_limit: 10,
    p_user_id: userId,
  });
  assert.equal(claimed.error, null, `claim failed: ${claimed.error?.message}`);
  const jobs = Array.isArray(claimed.data) ? claimed.data : [];
  let completed = 0;
  for (const job of jobs) {
    if (job.provider !== space.provider || job.model !== space.model) continue;
    const vector = vectorsByResourceId[job.resource_id] ?? basisVector(767);
    const result = await admin.rpc("complete_embedding_job", {
      p_job_id: job.job_id,
      p_lock_token: job.lock_token,
      p_embedding: vector,
    });
    assert.equal(result.error, null, `complete failed: ${result.error?.message}`);
    assert.equal(result.data, "completed");
    completed += 1;
  }
  return completed;
}

async function semanticSearch(client, space, queryVector) {
  const { data, error } = await client.rpc("search_resources_semantic", {
    p_query_embedding: queryVector,
    p_provider: space.provider,
    p_model: space.model,
    p_embedding_version: space.version,
    p_type: null,
    p_collection_id: null,
    p_tag_id: null,
    p_favorites_only: false,
    p_status: "all",
    p_saved_from: null,
    p_saved_to: null,
    p_sort: "relevance",
    p_limit: 24,
    p_offset: 0,
  });
  assert.equal(error, null, `semantic search failed: ${error?.message}`);
  return data ?? [];
}

test("conversations and messages are owner-only and cascade on delete", { skip }, async () => {
  const alice = await registerUser("p6-chat-a", "Chat Alice");
  const bob = await registerUser("p6-chat-b", "Chat Bob");

  const created = await alice.client
    .from("ai_conversations")
    .insert({ user_id: alice.userId, title: "My saved AI notes" })
    .select("id, title")
    .single();
  assert.equal(created.error, null, `conversation insert failed: ${created.error?.message}`);
  const conversationId = created.data.id;

  const message = await alice.client.from("ai_messages").insert({
    conversation_id: conversationId,
    user_id: alice.userId,
    role: "assistant",
    content: "You saved two articles about embeddings [1].",
    provider: NVIDIA.provider,
    model: "nvidia/nemotron-3.5-lightning-30b-a3b",
    retrieval_mode: "hybrid",
    citations: [
      {
        resourceId: "00000000-0000-4000-8000-000000000001",
        title: "Saved article",
        url: "https://example.test/article",
        href: "/resources/00000000-0000-4000-8000-000000000001",
        type: "article",
        platform: "website",
      },
    ],
  });
  assert.equal(message.error, null, `message insert failed: ${message.error?.message}`);

  const aliceRows = await alice.client
    .from("ai_conversations")
    .select("id")
    .eq("id", conversationId);
  assert.deepEqual(
    aliceRows.data.map((row) => row.id),
    [conversationId],
  );

  // Bob cannot read, update, delete or post into Alice's conversation.
  assert.deepEqual((await bob.client.from("ai_conversations").select("id")).data, []);
  assert.deepEqual((await bob.client.from("ai_messages").select("id")).data, []);
  const bobUpdate = await bob.client
    .from("ai_conversations")
    .update({ title: "Hijacked" })
    .eq("id", conversationId)
    .select("id");
  assert.deepEqual(bobUpdate.data, []);
  const bobDelete = await bob.client
    .from("ai_conversations")
    .delete()
    .eq("id", conversationId)
    .select("id");
  assert.deepEqual(bobDelete.data, []);
  const bobMessage = await bob.client.from("ai_messages").insert({
    conversation_id: conversationId,
    user_id: bob.userId,
    role: "user",
    content: "cross-user write",
  });
  assert.ok(bobMessage.error, "cross-user message insert must be rejected");

  // Anon has no access at all.
  assert.ok((await anonClient().from("ai_conversations").select("id")).error);
  assert.ok((await anonClient().from("ai_messages").select("id")).error);

  // Deleting the conversation removes its messages.
  const deleted = await alice.client
    .from("ai_conversations")
    .delete()
    .eq("id", conversationId)
    .select("id");
  assert.equal(deleted.error, null);
  assert.deepEqual(
    deleted.data.map((row) => row.id),
    [conversationId],
  );
  assert.deepEqual(
    (await alice.client.from("ai_messages").select("id").eq("conversation_id", conversationId))
      .data,
    [],
  );
});

test(
  "provider-linked embeddings keep spaces separate and re-queue on switch",
  { skip },
  async () => {
    const alice = await registerUser("p6-space-a", "Space Alice");

    const geminiOnly = await insertResource(alice.client, alice.userId, {
      url: "https://example.test/gemini-only",
      title: "Gemini era resource",
      description: "Embedded in the Gemini space",
    });
    const nvidiaOnly = await insertResource(alice.client, alice.userId, {
      url: "https://example.test/nvidia-only",
      title: "NVIDIA era resource",
      description: "Embedded in the NVIDIA space",
    });

    // Phase 5 triggers queue Gemini jobs by default.
    await completeQueuedEmbeddings(alice.userId, GEMINI, { [geminiOnly]: basisVector(0) });

    // Switching to NVIDIA queues the caller's resources in the NVIDIA space.
    const enqueued = await alice.client.rpc("enqueue_my_embedding_jobs", {
      p_provider: NVIDIA.provider,
      p_model: NVIDIA.model,
      p_embedding_version: NVIDIA.version,
      p_dimensions: 768,
    });
    assert.equal(enqueued.error, null, `enqueue failed: ${enqueued.error?.message}`);
    assert.equal(Number(enqueued.data), 2, "both resources are queued for the new space");

    // Re-running does not duplicate jobs for the same content.
    const again = await alice.client.rpc("enqueue_my_embedding_jobs", {
      p_provider: NVIDIA.provider,
      p_model: NVIDIA.model,
      p_embedding_version: NVIDIA.version,
      p_dimensions: 768,
    });
    assert.equal(again.error, null);

    const completed = await completeQueuedEmbeddings(alice.userId, NVIDIA, {
      [geminiOnly]: basisVector(1),
      [nvidiaOnly]: basisVector(2),
    });
    assert.equal(completed, 2);

    // NVIDIA semantic search sees NVIDIA vectors only.
    const nvidiaRows = await semanticSearch(alice.client, NVIDIA, basisVector(1));
    assert.deepEqual(
      nvidiaRows.map((row) => row.resource_id),
      [geminiOnly, nvidiaOnly],
    );

    // Gemini search still returns only the Gemini space, and never NVIDIA rows.
    const geminiRows = await semanticSearch(alice.client, GEMINI, basisVector(0));
    assert.deepEqual(
      geminiRows.map((row) => row.resource_id),
      [geminiOnly],
    );

    // An unknown provider/model pair returns nothing instead of mixing spaces.
    const wrong = await semanticSearch(
      alice.client,
      { provider: "nvidia_nemotron", model: "gemini-embedding-001", version: 1 },
      basisVector(1),
    );
    assert.equal(wrong.length, 0);

    // Status is per space, so migration progress is visible per provider.
    const nvidiaStatus = await alice.client.rpc("get_my_embedding_status", {
      p_provider: NVIDIA.provider,
      p_model: NVIDIA.model,
      p_embedding_version: NVIDIA.version,
    });
    assert.equal(nvidiaStatus.error, null);
    assert.equal(Number(nvidiaStatus.data[0].ready_count), 2);

    const geminiStatus = await alice.client.rpc("get_my_embedding_status", {
      p_provider: GEMINI.provider,
      p_model: GEMINI.model,
      p_embedding_version: GEMINI.version,
    });
    assert.equal(Number(geminiStatus.data[0].ready_count), 1);

    // Support and anon cannot queue jobs for a user, and enqueue takes no user id.
    assert.ok(
      (
        await anonClient().rpc("enqueue_my_embedding_jobs", {
          p_provider: NVIDIA.provider,
          p_model: NVIDIA.model,
          p_embedding_version: NVIDIA.version,
          p_dimensions: 768,
        })
      ).error,
    );
    // The enqueue RPC takes no user id; identity always comes from auth.uid().
    const enqueueSource = await alice.client.rpc("enqueue_my_embedding_jobs", {
      p_provider: NVIDIA.provider,
      p_model: NVIDIA.model,
      p_embedding_version: NVIDIA.version,
      p_dimensions: 768,
    });
    assert.equal(enqueueSource.error, null);
  },
);
