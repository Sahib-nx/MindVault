// MindVault Phase 3 — library database and security tests
// ---------------------------------------------------------------------------
// Run with: npm run test:auth (runs every file in tests/) or node --test tests/
//
// These tests exercise the real MindVault tables, constraints and RLS policies
// against a DEDICATED TEST Supabase project (never production). Set these
// variables in your shell:
//
//   TEST_SUPABASE_URL=https://<test-project>.supabase.co
//   TEST_SUPABASE_PUBLISHABLE_KEY=sb_publishable_...
//   TEST_SUPABASE_SECRET_KEY=sb_secret_...
//
// The test project must have the MindVault migrations applied. Tests create
// two temporary @example.test users and delete them at the end. Without the
// variables every test is skipped.

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createClient } from "@supabase/supabase-js";

const url = process.env.TEST_SUPABASE_URL;
const publishableKey = process.env.TEST_SUPABASE_PUBLISHABLE_KEY;
const secretKey = process.env.TEST_SUPABASE_SECRET_KEY;
const enabled = Boolean(url && publishableKey && secretKey);
const skip = enabled
  ? false
  : "Set TEST_SUPABASE_URL, TEST_SUPABASE_PUBLISHABLE_KEY and TEST_SUPABASE_SECRET_KEY to run library tests.";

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

// ---------------------------------------------------------------------------
// Resources
// ---------------------------------------------------------------------------

test("resource create, edit, favorite, archive, restore and delete", { skip }, async () => {
  const alice = await registerUser("res-crud", "Resource Test");

  const { data: created, error: createError } = await alice.client
    .from("resources")
    .insert({
      user_id: alice.userId,
      original_url: "https://example.test/articles/first-link?x=1",
      normalized_url: "https://example.test/articles/first-link?x=1",
      title: "First link",
      description: "A short note",
      platform: "website",
      resource_type: "article",
    })
    .select("id, title, status, is_favorite")
    .single();
  assert.equal(createError, null, `create failed: ${createError?.message}`);
  assert.equal(created.status, "unread");
  assert.equal(created.is_favorite, false);

  // Edit details and favorite.
  const { data: edited, error: editError } = await alice.client
    .from("resources")
    .update({
      title: "First link, edited",
      description: "Updated note",
      resource_type: "video",
      status: "learning",
      is_favorite: true,
    })
    .eq("id", created.id)
    .eq("user_id", alice.userId)
    .select("title, description, resource_type, status, is_favorite")
    .single();
  assert.equal(editError, null, `edit failed: ${editError?.message}`);
  assert.equal(edited.title, "First link, edited");
  assert.equal(edited.resource_type, "video");
  assert.equal(edited.status, "learning");
  assert.equal(edited.is_favorite, true);

  // Toggle favorite off.
  const { data: unfavorited, error: favoriteError } = await alice.client
    .from("resources")
    .update({ is_favorite: false })
    .eq("id", created.id)
    .select("is_favorite")
    .single();
  assert.equal(favoriteError, null);
  assert.equal(unfavorited.is_favorite, false);

  // Archive and restore.
  const { data: archived } = await alice.client
    .from("resources")
    .update({ status: "archived" })
    .eq("id", created.id)
    .select("status")
    .single();
  assert.equal(archived.status, "archived");

  const { data: restored } = await alice.client
    .from("resources")
    .update({ status: "unread" })
    .eq("id", created.id)
    .select("status")
    .single();
  assert.equal(restored.status, "unread");

  // Delete.
  const { data: deleted } = await alice.client
    .from("resources")
    .delete()
    .eq("id", created.id)
    .eq("user_id", alice.userId)
    .select("id");
  assert.equal(deleted?.length, 1);

  const { data: afterDelete } = await alice.client
    .from("resources")
    .select("id")
    .eq("id", created.id);
  assert.equal(afterDelete?.length ?? 0, 0);
});

test("duplicate URL detection is per user, not global", { skip }, async () => {
  const alice = await registerUser("dup-a", "Dup A");
  const bob = await registerUser("dup-b", "Dup B");
  const normalized = "https://example.test/shared-link?ref=test";

  const { data: first, error: firstError } = await alice.client
    .from("resources")
    .insert({
      user_id: alice.userId,
      original_url: normalized,
      normalized_url: normalized,
      title: "Alice link",
    })
    .select("id")
    .single();
  assert.equal(firstError, null, `first insert failed: ${firstError?.message}`);

  // The duplicate check query used by saveResourceAction finds the existing row.
  const { data: duplicate } = await alice.client
    .from("resources")
    .select("id, title")
    .eq("user_id", alice.userId)
    .eq("normalized_url", normalized)
    .limit(1)
    .maybeSingle();
  assert.equal(duplicate?.id, first.id, "the same user must find the existing row");

  // Another user can save the same URL: duplicate checks are user-scoped.
  const { data: bobRow, error: bobError } = await bob.client
    .from("resources")
    .insert({
      user_id: bob.userId,
      original_url: normalized,
      normalized_url: normalized,
      title: "Bob link",
    })
    .select("id")
    .single();
  assert.equal(bobError, null, `second user should save the same URL: ${bobError?.message}`);
  assert.notEqual(bobRow.id, first.id);

  // Bob's duplicate check must not see Alice's row.
  const { data: bobDuplicate } = await bob.client
    .from("resources")
    .select("id, title")
    .eq("user_id", bob.userId)
    .eq("normalized_url", normalized)
    .limit(1)
    .maybeSingle();
  assert.equal(bobDuplicate?.id, bobRow.id);
});

// ---------------------------------------------------------------------------
// Collections
// ---------------------------------------------------------------------------

test("collection create, edit, nested validation and delete behaviour", { skip }, async () => {
  const alice = await registerUser("col", "Collection Test");

  const { data: parent, error: parentError } = await alice.client
    .from("collections")
    .insert({ user_id: alice.userId, name: "Parent", description: "Top level" })
    .select("id")
    .single();
  assert.equal(parentError, null, `parent create failed: ${parentError?.message}`);

  const { data: child, error: childError } = await alice.client
    .from("collections")
    .insert({
      user_id: alice.userId,
      name: "Child",
      parent_collection_id: parent.id,
    })
    .select("id, parent_collection_id")
    .single();
  assert.equal(childError, null, `child create failed: ${childError?.message}`);
  assert.equal(child.parent_collection_id, parent.id);

  // Edit name and description.
  const { data: edited, error: editError } = await alice.client
    .from("collections")
    .update({ name: "Parent, edited", description: "Updated" })
    .eq("id", parent.id)
    .select("name, description")
    .single();
  assert.equal(editError, null);
  assert.equal(edited.name, "Parent, edited");

  // Self-parent is blocked.
  const { error: selfError } = await alice.client
    .from("collections")
    .update({ parent_collection_id: parent.id })
    .eq("id", parent.id);
  assert.ok(selfError, "a collection must not be its own parent");
  assert.equal(selfError.code, "23514");

  // Cycle is blocked.
  const { error: cycleError } = await alice.client
    .from("collections")
    .update({ parent_collection_id: child.id })
    .eq("id", parent.id);
  assert.ok(cycleError, "a collection cycle must be rejected");
  assert.equal(cycleError.code, "23514");

  // Assign a resource, then delete the parent collection.
  const { data: resource } = await alice.client
    .from("resources")
    .insert({
      user_id: alice.userId,
      original_url: "https://example.test/col-resource",
      title: "Collection resource",
    })
    .select("id")
    .single();

  const { error: linkError } = await alice.client.from("resource_collections").insert({
    resource_id: resource.id,
    collection_id: parent.id,
    user_id: alice.userId,
  });
  assert.equal(linkError, null, `link failed: ${linkError?.message}`);

  // Remove from collection.
  const { error: unlinkError } = await alice.client
    .from("resource_collections")
    .delete()
    .eq("resource_id", resource.id)
    .eq("collection_id", parent.id);
  assert.equal(unlinkError, null);

  // Link again, then delete the collection.
  await alice.client.from("resource_collections").insert({
    resource_id: resource.id,
    collection_id: parent.id,
    user_id: alice.userId,
  });
  const { error: deleteError } = await alice.client
    .from("collections")
    .delete()
    .eq("id", parent.id);
  assert.equal(deleteError, null, `delete failed: ${deleteError?.message}`);

  // Resource stays; child moves to the top level; link is gone.
  const { data: resourceAfter } = await alice.client
    .from("resources")
    .select("id")
    .eq("id", resource.id)
    .maybeSingle();
  assert.ok(resourceAfter?.id, "deleting a collection must keep its resources");

  const { data: childAfter } = await alice.client
    .from("collections")
    .select("id, parent_collection_id")
    .eq("id", child.id)
    .maybeSingle();
  assert.equal(childAfter?.parent_collection_id, null);

  const { data: linkAfter } = await alice.client
    .from("resource_collections")
    .select("resource_id")
    .eq("collection_id", parent.id);
  assert.equal(linkAfter?.length ?? 0, 0);
});

// ---------------------------------------------------------------------------
// Tags
// ---------------------------------------------------------------------------

test("tags are reused case-insensitively and link to resources", { skip }, async () => {
  const alice = await registerUser("tags", "Tag Test");

  const { data: tag, error: tagError } = await alice.client
    .from("tags")
    .insert({ user_id: alice.userId, name: "react" })
    .select("id, name")
    .single();
  assert.equal(tagError, null, `tag create failed: ${tagError?.message}`);

  // A different case or extra spaces violates the unique expression index.
  const { error: duplicateError } = await alice.client
    .from("tags")
    .insert({ user_id: alice.userId, name: " React " });
  assert.ok(duplicateError, "duplicate tag names must be rejected");
  assert.equal(duplicateError.code, "23505");

  const { data: existing } = await alice.client
    .from("tags")
    .select("id")
    .eq("user_id", alice.userId)
    .ilike("name", "react")
    .limit(1)
    .maybeSingle();
  assert.equal(existing?.id, tag.id, "an existing tag must be reused");

  const { data: resource } = await alice.client
    .from("resources")
    .insert({
      user_id: alice.userId,
      original_url: "https://example.test/tag-resource",
      title: "Tagged resource",
    })
    .select("id")
    .single();

  const { error: attachError } = await alice.client.from("resource_tags").insert({
    resource_id: resource.id,
    tag_id: tag.id,
    user_id: alice.userId,
  });
  assert.equal(attachError, null, `attach failed: ${attachError?.message}`);

  const { data: attached } = await alice.client
    .from("resource_tags")
    .select("tag_id")
    .eq("resource_id", resource.id);
  assert.equal(attached?.length, 1);

  const { error: detachError } = await alice.client
    .from("resource_tags")
    .delete()
    .eq("resource_id", resource.id)
    .eq("tag_id", tag.id);
  assert.equal(detachError, null);

  const { data: detached } = await alice.client
    .from("resource_tags")
    .select("tag_id")
    .eq("resource_id", resource.id);
  assert.equal(detached?.length ?? 0, 0);

  // Deleting the resource removes its tag links too.
  await alice.client.from("resource_tags").insert({
    resource_id: resource.id,
    tag_id: tag.id,
    user_id: alice.userId,
  });
  await alice.client.from("resources").delete().eq("id", resource.id);
  const { data: linksAfter } = await alice.client
    .from("resource_tags")
    .select("tag_id")
    .eq("tag_id", tag.id);
  assert.equal(linksAfter?.length ?? 0, 0);
});

// ---------------------------------------------------------------------------
// Security / ownership
// ---------------------------------------------------------------------------

test("users cannot read, edit or delete another user's resources", { skip }, async () => {
  const alice = await registerUser("sec-a", "Security A");
  const bob = await registerUser("sec-b", "Security B");

  const { data: resource } = await alice.client
    .from("resources")
    .insert({
      user_id: alice.userId,
      original_url: "https://example.test/private",
      title: "Alice private resource",
    })
    .select("id")
    .single();

  const { data: bobRead } = await bob.client.from("resources").select("id").eq("id", resource.id);
  assert.equal(bobRead?.length ?? 0, 0, "Bob must not read Alice's resource");

  const { data: bobUpdate } = await bob.client
    .from("resources")
    .update({ title: "Hacked" })
    .eq("id", resource.id)
    .select("id");
  assert.equal(bobUpdate?.length ?? 0, 0, "Bob must not edit Alice's resource");

  const { data: bobDelete } = await bob.client
    .from("resources")
    .delete()
    .eq("id", resource.id)
    .select("id");
  assert.equal(bobDelete?.length ?? 0, 0, "Bob must not delete Alice's resource");

  const { data: aliceStill } = await alice.client
    .from("resources")
    .select("title")
    .eq("id", resource.id)
    .maybeSingle();
  assert.equal(aliceStill?.title, "Alice private resource");
});

test("browser-supplied ownership is rejected by RLS", { skip }, async () => {
  const alice = await registerUser("own-a", "Owner A");
  const bob = await registerUser("own-b", "Owner B");

  // Bob tries to insert a resource owned by Alice.
  const { error: spoofResource } = await bob.client.from("resources").insert({
    user_id: alice.userId,
    original_url: "https://example.test/spoofed",
    title: "Spoofed",
  });
  assert.ok(spoofResource, "insert with another user's id must fail");

  // Bob tries to insert a collection owned by Alice.
  const { error: spoofCollection } = await bob.client.from("collections").insert({
    user_id: alice.userId,
    name: "Spoofed collection",
  });
  assert.ok(spoofCollection, "collection insert with another user's id must fail");

  // Bob tries to move his resource under Alice's collection.
  const { data: aliceCollection } = await alice.client
    .from("collections")
    .insert({ user_id: alice.userId, name: "Alice collection" })
    .select("id")
    .single();
  const { error: spoofParent } = await bob.client.from("collections").insert({
    user_id: bob.userId,
    name: "Bob child",
    parent_collection_id: aliceCollection.id,
  });
  assert.ok(spoofParent, "nesting under another user's collection must fail");
});

test("users cannot link another user's resources, collections or tags", { skip }, async () => {
  const alice = await registerUser("link-a", "Link A");
  const bob = await registerUser("link-b", "Link B");

  const { data: aliceResource } = await alice.client
    .from("resources")
    .insert({
      user_id: alice.userId,
      original_url: "https://example.test/alice-link",
      title: "Alice link",
    })
    .select("id")
    .single();
  const { data: aliceCollection } = await alice.client
    .from("collections")
    .insert({ user_id: alice.userId, name: "Alice collection" })
    .select("id")
    .single();
  const { data: aliceTag } = await alice.client
    .from("tags")
    .insert({ user_id: alice.userId, name: "alice-tag" })
    .select("id")
    .single();
  const { data: bobCollection } = await bob.client
    .from("collections")
    .insert({ user_id: bob.userId, name: "Bob collection" })
    .select("id")
    .single();
  const { data: bobTag } = await bob.client
    .from("tags")
    .insert({ user_id: bob.userId, name: "bob-tag" })
    .select("id")
    .single();
  const { data: bobResource } = await bob.client
    .from("resources")
    .insert({
      user_id: bob.userId,
      original_url: "https://example.test/bob-link",
      title: "Bob link",
    })
    .select("id")
    .single();

  // Bob cannot assign Alice's resource to Bob's collection.
  const { error: crossCollection } = await bob.client.from("resource_collections").insert({
    resource_id: aliceResource.id,
    collection_id: bobCollection.id,
    user_id: bob.userId,
  });
  assert.ok(crossCollection, "cross-user resource/collection link must fail");

  // Bob cannot attach Bob's tag to Alice's resource.
  const { error: crossTag } = await bob.client.from("resource_tags").insert({
    resource_id: aliceResource.id,
    tag_id: bobTag.id,
    user_id: bob.userId,
  });
  assert.ok(crossTag, "cross-user resource/tag link must fail");

  // Bob cannot assign his own resource to Alice's collection.
  const { error: crossAliceCollection } = await bob.client.from("resource_collections").insert({
    resource_id: bobResource.id,
    collection_id: aliceCollection.id,
    user_id: bob.userId,
  });
  assert.ok(crossAliceCollection, "using another user's collection must fail");

  // Bob cannot attach Alice's tag to his own resource.
  const { error: crossAliceTag } = await bob.client.from("resource_tags").insert({
    resource_id: bobResource.id,
    tag_id: aliceTag.id,
    user_id: bob.userId,
  });
  assert.ok(crossAliceTag, "using another user's tag must fail");

  // Bob cannot read Alice's collections or tags.
  const { data: bobSeesCollections } = await bob.client
    .from("collections")
    .select("id")
    .eq("id", aliceCollection.id);
  assert.equal(bobSeesCollections?.length ?? 0, 0);
  const { data: bobSeesTags } = await bob.client.from("tags").select("id").eq("id", aliceTag.id);
  assert.equal(bobSeesTags?.length ?? 0, 0);
});
