// MindVault Phase 4 — AI credential vault database and security tests
// ---------------------------------------------------------------------------
// Run with: npm test (runs every file in tests/) or
//           node --import tsx --test tests/
//
// These tests exercise the Phase 4 migration against a DEDICATED TEST Supabase
// project (never production). The Phase 4 migration
// (20261222010000_phase4_ai_credentials.sql) must be applied first. Set:
//
//   TEST_SUPABASE_URL=https://<test-project>.supabase.co
//   TEST_SUPABASE_PUBLISHABLE_KEY=sb_publishable_...
//   TEST_SUPABASE_SECRET_KEY=sb_secret_...
//
// The tests create temporary @example.test users and delete them at the end.
// No real provider keys are used: only placeholder ciphertext values.
// Without the variables every test is skipped.

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createClient } from "@supabase/supabase-js";

const url = process.env.TEST_SUPABASE_URL;
const publishableKey = process.env.TEST_SUPABASE_PUBLISHABLE_KEY;
const secretKey = process.env.TEST_SUPABASE_SECRET_KEY;
const enabled = Boolean(url && publishableKey && secretKey);
const skip = enabled
  ? false
  : "Set TEST_SUPABASE_URL, TEST_SUPABASE_PUBLISHABLE_KEY and TEST_SUPABASE_SECRET_KEY to run AI credential tests.";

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

function placeholderCredential(userId, provider) {
  return {
    user_id: userId,
    provider,
    encrypted_api_key: Buffer.from("placeholder-ciphertext-not-a-real-key").toString("base64"),
    iv: Buffer.alloc(12, 1).toString("base64"),
    auth_tag: Buffer.alloc(16, 2).toString("base64"),
    encryption_version: 1,
  };
}

test(
  "anon and authenticated clients cannot read or write user_ai_credentials",
  { skip },
  async () => {
    const alice = await registerUser("ai-vault-deny", "AI Vault Deny");
    const admin = adminClient();

    // Anonymous (publishable key, no session) has no table privileges.
    const anonSelect = await anonClient().from("user_ai_credentials").select("id").limit(1);
    assert.ok(anonSelect.error, "anon select must be rejected");
    assert.equal(anonSelect.data, null);

    // Authenticated users also have no grants, even for their own user id.
    const authSelect = await alice.client.from("user_ai_credentials").select("id").limit(1);
    assert.ok(authSelect.error, "authenticated select must be rejected");
    assert.equal(authSelect.data, null);

    const authInsert = await alice.client
      .from("user_ai_credentials")
      .insert(placeholderCredential(alice.userId, "google_gemini"))
      .select("id")
      .single();
    assert.ok(authInsert.error, "authenticated insert must be rejected");
    assert.equal(authInsert.data, null);

    const authUpdate = await alice.client
      .from("user_ai_credentials")
      .update({ validation_status: "connected" })
      .eq("user_id", alice.userId)
      .select("id");
    assert.ok(authUpdate.error, "authenticated update must be rejected");
    assert.equal(authUpdate.data, null);

    const authDelete = await alice.client
      .from("user_ai_credentials")
      .delete()
      .eq("user_id", alice.userId)
      .select("id");
    assert.ok(authDelete.error, "authenticated delete must be rejected");
    assert.equal(authDelete.data, null);

    // The server-only service role is the only path that can use the vault.
    const adminInsert = await admin
      .from("user_ai_credentials")
      .insert(placeholderCredential(alice.userId, "google_gemini"))
      .select("id, user_id, provider, validation_status, last_tested_at, last_validated_at")
      .single();
    assert.equal(adminInsert.error, null, `admin insert failed: ${adminInsert.error?.message}`);
    assert.equal(adminInsert.data.user_id, alice.userId);
    assert.equal(adminInsert.data.provider, "google_gemini");
    assert.equal(adminInsert.data.validation_status, null);
    assert.equal(adminInsert.data.last_tested_at, null);
    assert.equal(adminInsert.data.last_validated_at, null);

    // One row per user and provider.
    const duplicate = await admin
      .from("user_ai_credentials")
      .insert(placeholderCredential(alice.userId, "google_gemini"))
      .select("id")
      .single();
    assert.ok(duplicate.error, "duplicate provider row must be rejected");
    assert.equal(duplicate.error.code, "23505");

    // A second provider is independent.
    const secondProvider = await admin
      .from("user_ai_credentials")
      .insert(placeholderCredential(alice.userId, "nvidia_nemotron"))
      .select("id, provider")
      .single();
    assert.equal(
      secondProvider.error,
      null,
      `second provider failed: ${secondProvider.error?.message}`,
    );
    assert.equal(secondProvider.data.provider, "nvidia_nemotron");

    // The service role can still only delete the requested user's row when
    // filtered, which mirrors the vault's user-scoped queries.
    const removed = await admin
      .from("user_ai_credentials")
      .delete()
      .eq("user_id", alice.userId)
      .eq("provider", "google_gemini")
      .select("id");
    assert.equal(removed.error, null, `admin delete failed: ${removed.error?.message}`);
    assert.equal(removed.data.length, 1);

    const remaining = await admin
      .from("user_ai_credentials")
      .select("provider")
      .eq("user_id", alice.userId);
    assert.equal(remaining.error, null);
    assert.deepEqual(
      remaining.data.map((row) => row.provider),
      ["nvidia_nemotron"],
    );
  },
);

test("AI preferences use the user-scoped settings path and respect RLS", { skip }, async () => {
  const alice = await registerUser("ai-pref-a", "AI Pref Alice");
  const bob = await registerUser("ai-pref-b", "AI Pref Bob");

  const ownUpdate = await alice.client
    .from("user_settings")
    .update({
      preferred_ai_provider: "google_gemini",
      preferred_ai_model: "gemini-3.5-flash-lite",
    })
    .eq("user_id", alice.userId)
    .select("user_id, preferred_ai_provider, preferred_ai_model")
    .single();
  assert.equal(ownUpdate.error, null, `own settings update failed: ${ownUpdate.error?.message}`);
  assert.equal(ownUpdate.data.preferred_ai_provider, "google_gemini");
  assert.equal(ownUpdate.data.preferred_ai_model, "gemini-3.5-flash-lite");

  // Bob cannot change Alice's preferences through the browser-facing client.
  const crossUpdate = await bob.client
    .from("user_settings")
    .update({
      preferred_ai_provider: "nvidia_nemotron",
      preferred_ai_model: "nvidia/nemotron-3.5-lightning-30b-a3b",
    })
    .eq("user_id", alice.userId)
    .select("user_id");
  assert.equal(crossUpdate.error, null, "RLS filters the row rather than leaking it");
  assert.equal(crossUpdate.data.length, 0);

  const aliceSettings = await alice.client
    .from("user_settings")
    .select("preferred_ai_provider, preferred_ai_model")
    .eq("user_id", alice.userId)
    .single();
  assert.equal(aliceSettings.error, null);
  assert.equal(aliceSettings.data.preferred_ai_provider, "google_gemini");
  assert.equal(aliceSettings.data.preferred_ai_model, "gemini-3.5-flash-lite");

  // A client-supplied user id is still constrained by RLS.
  const spoofInsert = await bob.client.from("user_settings").insert({
    user_id: alice.userId,
    preferred_ai_provider: "nvidia_nemotron",
  });
  assert.ok(spoofInsert.error, "spoofed settings insert must be rejected");
});
