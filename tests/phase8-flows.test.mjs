// MindVault Phase 8 — live sharing database tests (skipped without test infra)
// ---------------------------------------------------------------------------
// Run with `npm test` only against a DEDICATED TEST Supabase project that has
// every migration through 20261222015000_phase8_sharing_hardening.sql applied.
// Never point these variables at production or at the project in .env.local.
//
//   TEST_SUPABASE_URL=https://<test-project>.supabase.co
//   TEST_SUPABASE_PUBLISHABLE_KEY=sb_publishable_...
//   TEST_SUPABASE_SECRET_KEY=sb_secret_...
//
// The tests create temporary @example.test users and delete them afterward.
// Without the variables, both tests are skipped and no network or database
// calls run.

import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { after, test } from "node:test";

import { createClient } from "@supabase/supabase-js";

const url = process.env.TEST_SUPABASE_URL;
const publishableKey = process.env.TEST_SUPABASE_PUBLISHABLE_KEY;
const secretKey = process.env.TEST_SUPABASE_SECRET_KEY;
const enabled = Boolean(url && publishableKey && secretKey);
const skip = enabled
  ? false
  : "Set TEST_SUPABASE_URL, TEST_SUPABASE_PUBLISHABLE_KEY and TEST_SUPABASE_SECRET_KEY to run Phase 8 sharing tests.";

const PASSWORD = "test-password-123";
const createdUserIds = [];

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

function newShareToken() {
  const token = randomBytes(32).toString("base64url");
  return { token, tokenHash: createHash("sha256").update(token, "utf8").digest("hex") };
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
    })
    .select("id")
    .single();
  assert.equal(error, null, `resource insert failed: ${error?.message}`);
  assert.ok(data.id, "resource insert must return an id");
  return data.id;
}

async function insertShare(client, userId, resourceId, tokenHash, expiresAt = null) {
  const { data, error } = await client
    .from("resource_shares")
    .insert({
      user_id: userId,
      resource_id: resourceId,
      token_hash: tokenHash,
      expires_at: expiresAt,
    })
    .select("id, resource_id, expires_at, revoked_at, created_at")
    .single();
  assert.equal(error, null, `share insert failed: ${error?.message}`);
  assert.ok(data.id, "share insert must return an id");
  return data;
}

async function readPublicShare(tokenHash) {
  return anonClient().rpc("get_shared_resource", { p_token_hash: tokenHash });
}

after(async () => {
  if (!enabled) return;
  const admin = adminClient();
  for (const id of createdUserIds) {
    await admin.auth.admin.deleteUser(id);
  }
});

test(
  "share rows are hash-only, owner-scoped through RLS and expose whitelisted public fields",
  { skip },
  async () => {
    const alice = await registerUser("p8-share-a", "Alice Owner");
    const bob = await registerUser("p8-share-b", "Bob Other");
    const resourceId = await insertResource(alice.client, alice.userId, {
      url: "https://example.test/sharing/guide",
      title: "Shared guide",
      description: "Public description only",
      type: "article",
      platform: "website",
    });
    const { tokenHash } = newShareToken();
    const share = await insertShare(alice.client, alice.userId, resourceId, tokenHash);

    // Owners can list summary columns but cannot retrieve the token hash.
    const ownRows = await alice.client
      .from("resource_shares")
      .select("id, resource_id, expires_at, revoked_at, created_at")
      .eq("id", share.id);
    assert.equal(ownRows.error, null);
    assert.equal(ownRows.data.length, 1);
    assert.equal(ownRows.data[0].resource_id, resourceId);

    const hashRead = await alice.client
      .from("resource_shares")
      .select("token_hash")
      .eq("id", share.id);
    assert.ok(hashRead.error, "authenticated owners must not read token_hash");

    // No client can delete a share row directly; revocation keeps the row.
    const directDelete = await alice.client
      .from("resource_shares")
      .delete()
      .eq("id", share.id)
      .select("id");
    assert.ok(directDelete.error, "authenticated clients must have no delete grant");

    // Another signed-in user cannot see or revoke the share.
    const bobRows = await bob.client.from("resource_shares").select("id").eq("id", share.id);
    assert.equal(bobRows.error, null);
    assert.deepEqual(bobRows.data, []);

    const bobRevoke = await bob.client
      .from("resource_shares")
      .update({ revoked_at: new Date().toISOString() })
      .eq("id", share.id)
      .select("id");
    assert.equal(bobRevoke.error, null);
    assert.deepEqual(bobRevoke.data, []);

    // Another user cannot create a share pointing at Alice's resource.
    const { tokenHash: bobHash } = newShareToken();
    const crossInsert = await bob.client.from("resource_shares").insert({
      user_id: bob.userId,
      resource_id: resourceId,
      token_hash: bobHash,
      expires_at: null,
    });
    assert.ok(crossInsert.error, "a share must belong to the resource owner");

    // Anonymous clients cannot read the table directly.
    const anonRows = await anonClient().from("resource_shares").select("id").limit(1);
    assert.ok(anonRows.error, "anonymous table access must be rejected");

    // Only the public RPC returns data, and only whitelisted fields.
    const publicResult = await readPublicShare(tokenHash);
    assert.equal(publicResult.error, null);
    assert.equal(publicResult.data.length, 1);
    assert.deepEqual(Object.keys(publicResult.data[0]).sort(), [
      "description",
      "platform",
      "resource_type",
      "title",
      "url",
    ]);
    assert.equal(publicResult.data[0].title, "Shared guide");
    assert.equal(publicResult.data[0].url, "https://example.test/sharing/guide");
    assert.equal(publicResult.data[0].description, "Public description only");
    assert.equal(publicResult.data[0].resource_type, "article");
    assert.equal(publicResult.data[0].platform, "website");
    const serialized = JSON.stringify(publicResult.data);
    for (const forbidden of [alice.email, alice.userId, bob.userId, resourceId, tokenHash]) {
      assert.equal(
        serialized.includes(forbidden),
        false,
        `public response must not leak ${forbidden}`,
      );
    }
  },
);

test(
  "revoked, expired, invalid and deleted-resource share links all fail closed",
  { skip },
  async () => {
    const alice = await registerUser("p8-life-a", "Alice Lifecycle");
    const resourceId = await insertResource(alice.client, alice.userId, {
      url: "https://example.test/sharing/lifecycle",
      title: "Lifecycle resource",
      description: "Still private when revoked",
    });

    // Active share is visible through the RPC.
    const active = newShareToken();
    const activeShare = await insertShare(alice.client, alice.userId, resourceId, active.tokenHash);
    const beforeRevoke = await readPublicShare(active.tokenHash);
    assert.equal(beforeRevoke.error, null);
    assert.equal(beforeRevoke.data.length, 1);

    // Owner revocation hides the share immediately without deleting the resource.
    const revoked = await alice.client
      .from("resource_shares")
      .update({ revoked_at: new Date().toISOString() })
      .eq("id", activeShare.id)
      .eq("user_id", alice.userId)
      .is("revoked_at", null)
      .select("id, resource_id, revoked_at")
      .maybeSingle();
    assert.equal(revoked.error, null);
    assert.ok(revoked.data?.revoked_at);
    assert.equal(revoked.data.resource_id, resourceId);

    const afterRevoke = await readPublicShare(active.tokenHash);
    assert.equal(afterRevoke.error, null);
    assert.deepEqual(afterRevoke.data, []);

    const stillExists = await alice.client
      .from("resources")
      .select("id, title")
      .eq("id", resourceId)
      .maybeSingle();
    assert.equal(stillExists.error, null);
    assert.equal(stillExists.data?.title, "Lifecycle resource");

    // Expired shares fail closed even though the row exists.
    const expired = newShareToken();
    await insertShare(
      alice.client,
      alice.userId,
      resourceId,
      expired.tokenHash,
      new Date(Date.now() - 60_000).toISOString(),
    );
    const expiredResult = await readPublicShare(expired.tokenHash);
    assert.equal(expiredResult.error, null);
    assert.deepEqual(expiredResult.data, []);

    // Invalid token hash formats return no rows and never expose data.
    for (const invalid of ["not-a-hash", "A".repeat(64), "a".repeat(63), "a".repeat(65), ""]) {
      const invalidResult = await readPublicShare(invalid);
      assert.equal(
        invalidResult.error,
        null,
        `invalid hash rejected safely: ${invalid.slice(0, 12)}`,
      );
      assert.deepEqual(invalidResult.data, []);
    }

    // Deleting the resource cascades its share rows and hides every link.
    const cascade = newShareToken();
    const cascadeShare = await insertShare(
      alice.client,
      alice.userId,
      resourceId,
      cascade.tokenHash,
    );
    const cascadeBefore = await readPublicShare(cascade.tokenHash);
    assert.equal(cascadeBefore.data.length, 1);

    const removed = await alice.client
      .from("resources")
      .delete()
      .eq("id", resourceId)
      .eq("user_id", alice.userId)
      .select("id");
    assert.equal(removed.error, null);
    assert.equal(removed.data.length, 1);

    const cascadeAfter = await readPublicShare(cascade.tokenHash);
    assert.equal(cascadeAfter.error, null);
    assert.deepEqual(cascadeAfter.data, []);

    const orphan = await alice.client
      .from("resource_shares")
      .select("id")
      .eq("id", cascadeShare.id);
    assert.equal(orphan.error, null);
    assert.deepEqual(orphan.data, []);
  },
);
