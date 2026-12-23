-- MindVault Phase 2 — initial schema
-- ---------------------------------------------------------------------------
-- Tables: profiles, user_settings, collections, resources, tags,
--         resource_collections, resource_tags
-- Security (RLS, policies, grants) lives in the next migration:
--         20261222003000_rls_policies.sql
--
-- Design notes
-- - Every user-owned row has a user_id (profiles: id) that references
--   auth.users(id) ON DELETE CASCADE, so deleting an account removes its data.
-- - Join tables carry user_id as well. Composite foreign keys to
--   (id, user_id) on the parent tables make cross-user links impossible at the
--   constraint level, not only in RLS policies.
-- - Helper functions live in the private schema. They are not exposed through
--   the Data API and EXECUTE is revoked from API roles.
-- ---------------------------------------------------------------------------

-- Extensions -----------------------------------------------------------------
-- pgcrypto is used for gen_random_uuid(); it is already enabled on Supabase
-- projects, this keeps local databases consistent.
create extension if not exists pgcrypto with schema extensions;

-- Private schema for internal helper functions ------------------------------
create schema if not exists private;
revoke all on schema private from public;

-- Shared trigger function: keep updated_at current ---------------------------
create or replace function private.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- A. profiles ----------------------------------------------------------------
create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text not null default '' check (char_length(btrim(display_name)) <= 80),
  avatar_url text check (avatar_url is null or char_length(avatar_url) <= 2048),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.profiles is 'Public profile data for each MindVault user. Created by trigger on auth.users insert.';

create trigger profiles_set_updated_at
  before update on public.profiles
  for each row execute function private.set_updated_at();

-- B. user_settings -----------------------------------------------------------
-- API provider keys are never stored here. They belong to the dedicated
-- server-side architecture planned for Phase 4.
create table public.user_settings (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references auth.users (id) on delete cascade,
  theme text not null default 'dark' check (theme in ('dark', 'light', 'system')),
  preferred_ai_provider text check (
    preferred_ai_provider is null
    or preferred_ai_provider in ('nvidia_nemotron', 'google_gemini')
  ),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.user_settings is 'Per-user preferences. Provider API keys are not stored in the database.';

create trigger user_settings_set_updated_at
  before update on public.user_settings
  for each row execute function private.set_updated_at();

-- C. collections -------------------------------------------------------------
create table public.collections (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 80),
  description text check (description is null or char_length(description) <= 500),
  icon text check (icon is null or char_length(icon) <= 40),
  color text check (color is null or char_length(color) <= 40),
  parent_collection_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint collections_id_user_id_key unique (id, user_id),
  -- Nested collections: the parent must belong to the same user.
  -- Deleting a parent keeps its children and moves them to the top level.
  constraint collections_parent_same_user_fkey
    foreign key (parent_collection_id, user_id)
    references public.collections (id, user_id)
    on delete set null (parent_collection_id),
  constraint collections_not_self_parent check (parent_collection_id is distinct from id)
);

comment on table public.collections is 'User collections. Supports one level of nesting per parent link; cycles are blocked by trigger.';

create index collections_user_id_idx on public.collections (user_id);
create index collections_user_parent_idx on public.collections (user_id, parent_collection_id);

-- Blocks self-parenting (also a CHECK constraint) and circular hierarchies.
-- Runs as the table owner (definer) so it can read the full chain even when
-- RLS would hide rows from the caller. It only raises errors; it never returns
-- data. EXECUTE is revoked from API roles in the RLS migration.
create or replace function private.enforce_collection_hierarchy()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_parent_user uuid;
  v_has_cycle boolean;
begin
  if new.parent_collection_id is null then
    return new;
  end if;

  if new.parent_collection_id = new.id then
    raise exception 'A collection cannot be its own parent.' using errcode = '23514';
  end if;

  select c.user_id
    into v_parent_user
    from public.collections c
   where c.id = new.parent_collection_id;

  if v_parent_user is null or v_parent_user <> new.user_id then
    raise exception 'Parent collection was not found for this user.' using errcode = '23503';
  end if;

  if tg_op = 'UPDATE' then
    with recursive ancestors (id) as (
      select new.parent_collection_id
      union
      select c.parent_collection_id
        from public.collections c
        join ancestors a on c.id = a.id
       where c.parent_collection_id is not null
    )
    select exists (select 1 from ancestors where id = new.id)
      into v_has_cycle;

    if v_has_cycle then
      raise exception 'Collection hierarchy cannot contain a cycle.' using errcode = '23514';
    end if;
  end if;

  return new;
end;
$$;

create trigger collections_enforce_hierarchy
  before insert or update of parent_collection_id, user_id on public.collections
  for each row execute function private.enforce_collection_hierarchy();

create trigger collections_set_updated_at
  before update on public.collections
  for each row execute function private.set_updated_at();

-- D. resources ---------------------------------------------------------------
-- Metadata fields are nullable: saving a URL must never depend on metadata
-- extraction (Phase 3). original_url is always kept exactly as saved.
create table public.resources (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  original_url text not null check (char_length(original_url) between 1 and 2048),
  normalized_url text check (normalized_url is null or char_length(normalized_url) <= 2048),
  title text check (title is null or char_length(title) <= 500),
  description text check (description is null or char_length(description) <= 5000),
  thumbnail_url text check (thumbnail_url is null or char_length(thumbnail_url) <= 2048),
  platform text check (platform is null or char_length(platform) <= 60),
  resource_type text not null default 'article' check (
    resource_type in ('video', 'reel', 'article', 'pdf', 'book', 'course')
  ),
  personal_notes text check (personal_notes is null or char_length(personal_notes) <= 20000),
  ai_summary text check (ai_summary is null or char_length(ai_summary) <= 20000),
  status text not null default 'unread' check (
    status in ('unread', 'learning', 'completed', 'archived')
  ),
  is_favorite boolean not null default false,
  is_important boolean not null default false,
  saved_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint resources_id_user_id_key unique (id, user_id)
);

comment on table public.resources is 'Saved resources. original_url is always preserved; metadata columns may stay null.';

create index resources_user_id_idx on public.resources (user_id);
create index resources_user_saved_at_idx on public.resources (user_id, saved_at desc);
create index resources_user_status_idx on public.resources (user_id, status);
create index resources_user_favorite_idx on public.resources (user_id) where is_favorite;
create index resources_user_normalized_url_idx on public.resources (user_id, normalized_url)
  where normalized_url is not null;

create trigger resources_set_updated_at
  before update on public.resources
  for each row execute function private.set_updated_at();

-- E. resource_collections ----------------------------------------------------
-- Many-to-many between resources and collections. user_id plus composite
-- foreign keys guarantee both rows belong to the same user.
create table public.resource_collections (
  resource_id uuid not null,
  collection_id uuid not null,
  user_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (resource_id, collection_id),
  constraint resource_collections_resource_fkey
    foreign key (resource_id, user_id)
    references public.resources (id, user_id)
    on delete cascade,
  constraint resource_collections_collection_fkey
    foreign key (collection_id, user_id)
    references public.collections (id, user_id)
    on delete cascade
);

create index resource_collections_collection_idx
  on public.resource_collections (collection_id, user_id);

-- F. tags --------------------------------------------------------------------
-- Duplicate names per user are blocked case-insensitively and ignoring
-- leading/trailing spaces by a unique expression index.
create table public.tags (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 50),
  created_at timestamptz not null default now(),
  constraint tags_id_user_id_key unique (id, user_id)
);

create unique index tags_user_id_normalized_name_key
  on public.tags (user_id, lower(btrim(name)));
create index tags_user_id_idx on public.tags (user_id);

-- G. resource_tags -----------------------------------------------------------
create table public.resource_tags (
  resource_id uuid not null,
  tag_id uuid not null,
  user_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (resource_id, tag_id),
  constraint resource_tags_resource_fkey
    foreign key (resource_id, user_id)
    references public.resources (id, user_id)
    on delete cascade,
  constraint resource_tags_tag_fkey
    foreign key (tag_id, user_id)
    references public.tags (id, user_id)
    on delete cascade
);

create index resource_tags_tag_idx on public.resource_tags (tag_id, user_id);

-- New-user trigger -----------------------------------------------------------
-- Creates a profile and default settings row for every new auth user.
-- SECURITY DEFINER is required because auth.users triggers run in the auth
-- schema and the new user has no write access to public tables yet.
-- Privilege-escalation safety:
-- - Fixed search_path (''); every object is schema-qualified.
-- - No dynamic SQL.
-- - Only reads id, email and raw_user_meta_data->>'display_name'.
-- - Never assigns roles, claims or app metadata.
create or replace function private.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_display_name text;
begin
  v_display_name := left(
    coalesce(
      nullif(btrim(new.raw_user_meta_data ->> 'display_name'), ''),
      nullif(split_part(coalesce(new.email, ''), '@', 1), ''),
      'MindVault user'
    ),
    80
  );

  insert into public.profiles (id, display_name)
  values (new.id, v_display_name)
  on conflict (id) do nothing;

  insert into public.user_settings (user_id)
  values (new.id)
  on conflict (user_id) do nothing;

  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function private.handle_new_user();

-- Trigger functions never need direct EXECUTE grants to fire.
revoke all on function private.set_updated_at() from public;
revoke all on function private.enforce_collection_hierarchy() from public;
revoke all on function private.handle_new_user() from public;
