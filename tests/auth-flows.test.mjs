// MindVault Phase 2 — authentication flow tests
// ---------------------------------------------------------------------------
// Run with: npm run test:auth
//
// These tests exercise real Supabase Auth and RLS against a DEDICATED TEST
// Supabase project (never production). Set these variables in your shell:
//
//   TEST_SUPABASE_URL=https://<test-project>.supabase.co
//   TEST_SUPABASE_PUBLISHABLE_KEY=sb_publishable_...
//   TEST_SUPABASE_SECRET_KEY=sb_secret_...
//
// The test project must have the MindVault migrations applied. Tests create
// two temporary users with random @example.test addresses and delete them at
// the end. When the variables are missing, every test is skipped.

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createClient } from "@supabase/supabase-js";

const url = process.env.TEST_SUPABASE_URL;
const publishableKey = process.env.TEST_SUPABASE_PUBLISHABLE_KEY;
const secretKey = process.env.TEST_SUPABASE_SECRET_KEY;
const enabled = Boolean(url && publishableKey && secretKey);
const skip = enabled
  ? false
  : "Set TEST_SUPABASE_URL, TEST_SUPABASE_PUBLISHABLE_KEY and TEST_SUPABASE_SECRET_KEY to run auth tests.";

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

/** Registers a user, confirms the email when needed, and returns a signed-in client. */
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
    // Email confirmation is enabled on the project: confirm via admin, then sign in.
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

test("registration creates profile and settings rows", { skip }, async () => {
  const user = await registerUser("register", "Register Test");

  const { data: profile, error: profileError } = await user.client
    .from("profiles")
    .select("id, display_name")
    .eq("id", user.userId)
    .maybeSingle();
  assert.equal(profileError, null);
  assert.equal(profile?.display_name, "Register Test");

  const { data: settings, error: settingsError } = await user.client
    .from("user_settings")
    .select("user_id, theme")
    .eq("user_id", user.userId)
    .maybeSingle();
  assert.equal(settingsError, null);
  assert.equal(settings?.theme, "dark");
});

test("login returns a valid session for the user", { skip }, async () => {
  const user = await registerUser("login", "Login Test");
  const client = anonClient();

  const { data, error } = await client.auth.signInWithPassword({
    email: user.email,
    password: PASSWORD,
  });
  assert.equal(error, null);
  assert.ok(data.session?.access_token, "login must return an access token");

  const claims = await client.auth.getClaims();
  assert.equal(claims.error, null);
  assert.equal(claims.data?.claims?.sub, user.userId);
});

test("wrong password is rejected", { skip }, async () => {
  const user = await registerUser("wrongpass", "Wrong Pass");
  const client = anonClient();

  const { error } = await client.auth.signInWithPassword({
    email: user.email,
    password: "not-the-right-password",
  });
  assert.ok(error, "wrong password must return an error");
});

test("logout clears the session", { skip }, async () => {
  const user = await registerUser("logout", "Logout Test");
  const { error } = await user.client.auth.signOut();
  assert.equal(error, null);

  const { data } = await user.client.auth.getSession();
  assert.equal(data.session, null, "session must be empty after sign-out");
});

test("users cannot read or change each other's data", { skip }, async () => {
  const alice = await registerUser("alice", "Alice Test");
  const bob = await registerUser("bob", "Bob Test");

  const { data: resource, error: resourceError } = await alice.client
    .from("resources")
    .insert({ user_id: alice.userId, original_url: "https://example.test/alice" })
    .select("id")
    .single();
  assert.equal(resourceError, null);
  assert.ok(resource?.id);

  const { data: collection, error: collectionError } = await alice.client
    .from("collections")
    .insert({ user_id: alice.userId, name: "Alice collection" })
    .select("id")
    .single();
  assert.equal(collectionError, null);

  // Bob cannot read Alice's resource.
  const { data: bobReads } = await bob.client.from("resources").select("id").eq("id", resource.id);
  assert.equal(bobReads?.length ?? 0, 0, "Bob must not see Alice's resource");

  // Bob cannot modify Alice's collection.
  const { data: bobUpdate } = await bob.client
    .from("collections")
    .update({ name: "Hacked" })
    .eq("id", collection.id)
    .select("id");
  assert.equal(bobUpdate?.length ?? 0, 0, "Bob must not modify Alice's collection");

  // Bob cannot link Alice's resource to Bob's collection.
  const { data: bobCollection } = await bob.client
    .from("collections")
    .insert({ user_id: bob.userId, name: "Bob collection" })
    .select("id")
    .single();
  const { error: linkError } = await bob.client.from("resource_collections").insert({
    resource_id: resource.id,
    collection_id: bobCollection.id,
    user_id: bob.userId,
  });
  assert.ok(linkError, "cross-user resource/collection link must be rejected");

  // Bob cannot tag Alice's resource with Bob's tag.
  const { data: bobTag } = await bob.client
    .from("tags")
    .insert({ user_id: bob.userId, name: "Bob tag" })
    .select("id")
    .single();
  const { error: tagLinkError } = await bob.client.from("resource_tags").insert({
    resource_id: resource.id,
    tag_id: bobTag.id,
    user_id: bob.userId,
  });
  assert.ok(tagLinkError, "cross-user resource/tag link must be rejected");
});

test("signed-out clients cannot read protected tables", { skip }, async () => {
  const anonymous = anonClient();
  const { data, error } = await anonymous.from("resources").select("id");
  assert.ok(error, "anonymous access must fail");
  assert.equal(data, null);
});

test("password reset request is accepted without revealing account state", { skip }, async () => {
  const user = await registerUser("reset", "Reset Test");
  const client = anonClient();

  const { error } = await client.auth.resetPasswordForEmail(user.email);
  assert.equal(error, null);

  const { error: unknownError } = await client.auth.resetPasswordForEmail(uniqueEmail("missing"));
  assert.equal(unknownError, null, "unknown emails must not reveal whether an account exists");
});
