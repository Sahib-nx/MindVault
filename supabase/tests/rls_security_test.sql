-- MindVault Phase 2 — Row Level Security tests (pgTAP)
-- Run with: npm run test:db   (needs the local Supabase stack: `supabase start`)
-- These tests run inside one transaction and roll back all changes.
--
-- Two users are created in auth.users. The on_auth_user_created trigger must
-- create their profiles and settings rows. Requests are simulated by switching
-- to the `authenticated` / `anon` role and setting request.jwt.claims, which is
-- how auth.uid() resolves in Supabase.

begin;

create extension if not exists pgtap with schema extensions;
create extension if not exists pgcrypto with schema extensions;

set local search_path = public, extensions;

select plan(35);

-- Fixtures -------------------------------------------------------------------
-- Alice: 11111111-1111-1111-1111-111111111111
-- Bob:   22222222-2222-2222-2222-222222222222
insert into auth.users (
  id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at
)
values
  (
    '11111111-1111-1111-1111-111111111111',
    '00000000-0000-0000-0000-000000000000',
    'authenticated', 'authenticated', 'alice@example.test',
    crypt('test-password-123', gen_salt('bf')), now(),
    '{"provider":"email","providers":["email"]}',
    '{"display_name":"Alice"}', now(), now()
  ),
  (
    '22222222-2222-2222-2222-222222222222',
    '00000000-0000-0000-0000-000000000000',
    'authenticated', 'authenticated', 'bob@example.test',
    crypt('test-password-123', gen_salt('bf')), now(),
    '{"provider":"email","providers":["email"]}',
    '{"display_name":"Bob"}', now(), now()
  );

-- 1-2: trigger creates profile and settings rows for both users --------------
select is(
  (select count(*)::int from public.profiles
    where id in ('11111111-1111-1111-1111-111111111111', '22222222-2222-2222-2222-222222222222')),
  2,
  'on_auth_user_created creates a profile for each new user'
);

select is(
  (select count(*)::int from public.user_settings
    where user_id in ('11111111-1111-1111-1111-111111111111', '22222222-2222-2222-2222-222222222222')),
  2,
  'on_auth_user_created creates a settings row for each new user'
);

select is(
  (select display_name from public.profiles where id = '11111111-1111-1111-1111-111111111111'),
  'Alice',
  'profile display_name comes from sign-up metadata'
);

-- Act as Alice ---------------------------------------------------------------
set local role authenticated;
select set_config(
  'request.jwt.claims',
  '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}',
  true
);

-- 4: Alice sees only her own profile -----------------------------------------
select is(
  (select count(*)::int from public.profiles),
  1,
  'User A can read only their own profile'
);

-- 5-9: Alice creates her own rows and links them -----------------------------
select lives_ok(
  $$ insert into public.collections (id, user_id, name)
     values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa1', '11111111-1111-1111-1111-111111111111', 'Alice collection') $$,
  'User A can create their own collection'
);

select lives_ok(
  $$ insert into public.resources (id, user_id, original_url, title)
     values ('a1111111-1111-1111-1111-111111111111', '11111111-1111-1111-1111-111111111111', 'https://example.test/alice', 'Alice resource') $$,
  'User A can create their own resource'
);

select lives_ok(
  $$ insert into public.tags (id, user_id, name)
     values ('a3333333-3333-3333-3333-333333333333', '11111111-1111-1111-1111-111111111111', 'Python') $$,
  'User A can create their own tag'
);

select lives_ok(
  $$ insert into public.resource_collections (resource_id, collection_id, user_id)
     values ('a1111111-1111-1111-1111-111111111111', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa1', '11111111-1111-1111-1111-111111111111') $$,
  'User A can link their own resource to their own collection'
);

select lives_ok(
  $$ insert into public.resource_tags (resource_id, tag_id, user_id)
     values ('a1111111-1111-1111-1111-111111111111', 'a3333333-3333-3333-3333-333333333333', '11111111-1111-1111-1111-111111111111') $$,
  'User A can link their own resource to their own tag'
);

select lives_ok(
  $$ insert into public.collections (id, user_id, name)
     values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa2', '11111111-1111-1111-1111-111111111111', 'Alice nested collection') $$,
  'User A can create a top-level collection for nesting tests'
);

-- Act as Bob -----------------------------------------------------------------
select set_config(
  'request.jwt.claims',
  '{"sub":"22222222-2222-2222-2222-222222222222","role":"authenticated"}',
  true
);

select lives_ok(
  $$ insert into public.collections (id, user_id, name)
     values ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbb1', '22222222-2222-2222-2222-222222222222', 'Bob collection') $$,
  'User B can create their own collection'
);

select lives_ok(
  $$ insert into public.resources (id, user_id, original_url)
     values ('b2222222-2222-2222-2222-222222222222', '22222222-2222-2222-2222-222222222222', 'https://example.test/bob') $$,
  'User B can create their own resource'
);

select lives_ok(
  $$ insert into public.tags (id, user_id, name)
     values ('b4444444-4444-4444-4444-444444444444', '22222222-2222-2222-2222-222222222222', 'Design') $$,
  'User B can create their own tag'
);

-- 12-13: isolation on read ---------------------------------------------------
select is(
  (select count(*)::int from public.resources),
  1,
  'User B sees only their own resources, not User A resources'
);

select is(
  (select count(*)::int from public.collections),
  1,
  'User B sees only their own collections'
);

select is(
  (select count(*)::int from public.tags),
  1,
  'User B sees only their own tags'
);

-- 15-16: isolation on update -------------------------------------------------
select is(
  (with updated as (
     update public.collections set name = 'Hacked'
      where id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa1'
      returning id
   ) select count(*)::int from updated),
  0,
  'User B cannot modify User A collection'
);

select is(
  (with updated as (
     update public.resources set title = 'Hacked'
      where id = 'a1111111-1111-1111-1111-111111111111'
      returning id
   ) select count(*)::int from updated),
  0,
  'User B cannot modify User A resource'
);

-- 17-20: cross-user relationships are rejected -------------------------------
select throws_ok(
  $$ insert into public.resource_collections (resource_id, collection_id, user_id)
     values ('a1111111-1111-1111-1111-111111111111', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbb1', '22222222-2222-2222-2222-222222222222') $$,
  '42501',
  null,
  'User B cannot add User A resource to User B collection'
);

select throws_ok(
  $$ insert into public.resource_collections (resource_id, collection_id, user_id)
     values ('b2222222-2222-2222-2222-222222222222', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa1', '22222222-2222-2222-2222-222222222222') $$,
  '42501',
  null,
  'User B cannot add User B resource to User A collection'
);

select throws_ok(
  $$ insert into public.resource_tags (resource_id, tag_id, user_id)
     values ('a1111111-1111-1111-1111-111111111111', 'b4444444-4444-4444-4444-444444444444', '22222222-2222-2222-2222-222222222222') $$,
  '42501',
  null,
  'User B cannot tag User A resource with User B tag'
);

select throws_ok(
  $$ insert into public.resource_tags (resource_id, tag_id, user_id)
     values ('b2222222-2222-2222-2222-222222222222', 'a3333333-3333-3333-3333-333333333333', '22222222-2222-2222-2222-222222222222') $$,
  '42501',
  null,
  'User B cannot tag User B resource with User A tag'
);

-- 21: spoofing the owner column is rejected by RLS ---------------------------
select throws_ok(
  $$ insert into public.resource_collections (resource_id, collection_id, user_id)
     values ('a1111111-1111-1111-1111-111111111111', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbb1', '11111111-1111-1111-1111-111111111111') $$,
  '42501',
  null,
  'User B cannot spoof another user id in a relationship row'
);

-- 22: Bob cannot create a resource owned by Alice ----------------------------
select throws_ok(
  $$ insert into public.resources (id, user_id, original_url)
     values ('b5555555-5555-5555-5555-555555555555', '11111111-1111-1111-1111-111111111111', 'https://example.test/spoof') $$,
  '42501',
  null,
  'User B cannot insert a resource for User A'
);

-- 23: Bob can update his own profile -----------------------------------------
select lives_ok(
  $$ update public.profiles set display_name = 'Bob Builder'
      where id = '22222222-2222-2222-2222-222222222222' $$,
  'User B can update their own profile'
);

-- 24: profiles cannot be inserted directly by API users ----------------------
select throws_ok(
  $$ insert into public.profiles (id, display_name)
     values ('22222222-2222-2222-2222-222222222222', 'Fake') $$,
  '42501',
  null,
  'Authenticated users cannot insert profile rows directly'
);

-- Act as Alice again for hierarchy and tag rules -----------------------------
select set_config(
  'request.jwt.claims',
  '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}',
  true
);

-- 25: duplicate tag name for the same user (trimmed, case-insensitive) --------
select throws_ok(
  $$ insert into public.tags (user_id, name)
     values ('11111111-1111-1111-1111-111111111111', ' python ') $$,
  '23505',
  null,
  'Duplicate tag names for one user are rejected'
);

-- 26: self-parenting is rejected ---------------------------------------------
select throws_ok(
  $$ update public.collections
        set parent_collection_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa1'
      where id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa1' $$,
  '23514',
  null,
  'A collection cannot be its own parent'
);

-- 27: nesting under an own collection works ----------------------------------
select lives_ok(
  $$ update public.collections
        set parent_collection_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa1'
      where id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa2' $$,
  'User A can nest a collection under their own collection'
);

-- 28: circular hierarchy is rejected -----------------------------------------
select throws_ok(
  $$ update public.collections
        set parent_collection_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa2'
      where id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa1' $$,
  '23514',
  null,
  'A collection hierarchy cannot contain a cycle'
);

-- 29: cross-user parent is rejected ------------------------------------------
select throws_ok(
  $$ update public.collections
        set parent_collection_id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbb1'
      where id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa2' $$,
  '23503',
  null,
  'A collection cannot use another user collection as its parent'
);

-- 30: deleting a resource removes its relationship rows ----------------------
select lives_ok(
  $$ delete from public.resources where id = 'a1111111-1111-1111-1111-111111111111' $$,
  'User A can delete their own resource'
);

select is(
  (select count(*)::int from public.resource_collections)
  + (select count(*)::int from public.resource_tags),
  0,
  'Deleting a resource removes its collection and tag links'
);

-- Anonymous access -----------------------------------------------------------
reset role;
set local role anon;
select set_config('request.jwt.claims', '', true);

select throws_ok(
  $$ select count(*) from public.resources $$,
  '42501',
  null,
  'Anonymous visitors cannot read resources'
);

select throws_ok(
  $$ select count(*) from public.profiles $$,
  '42501',
  null,
  'Anonymous visitors cannot read profiles'
);

reset role;

select * from finish();
rollback;
