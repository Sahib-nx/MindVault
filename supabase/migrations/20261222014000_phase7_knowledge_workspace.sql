-- MindVault Phase 7 — personal notes, highlights, reminders, rediscovery,
-- recommendations and export
-- ---------------------------------------------------------------------------
-- This migration adds the knowledge-workspace tables. It does not change
-- Phase 4, 5 or 6 objects except by adding one new table for view tracking.
--
-- 1. public.notes            — personal notes, optionally linked to a resource
--                              and a collection. Notes survive resource or
--                              collection deletion (link becomes NULL).
-- 2. public.highlights       — saved excerpts with an optional annotation,
--                              colour and tags. Deleted with their resource.
-- 3. public.highlight_tags   — many-to-many between highlights and tags.
-- 4. public.resource_reminders — scheduled reminders with a timezone and a
--                              pending/completed state.
-- 5. public.resource_views   — last genuine detail-view time per resource,
--                              kept separate so viewing never disturbs
--                              resources.updated_at (and therefore search
--                              ranking or embedding freshness).
--
-- All tables are owner-owned through auth.users, have RLS enabled, strict
-- owner-only policies and composite foreign keys that make cross-user links
-- impossible at the constraint level. Notes also validate their optional links
-- in a trigger because ON DELETE SET NULL cannot be combined with a composite
-- owner foreign key.
--
-- Two authenticated, ownership-scoped read helpers are added:
--   * public.rediscover_resources(p_limit)
--   * public.recommend_related_resources(...)
-- plus one write helper:
--   * public.mark_resource_viewed(p_resource_id)
--
-- Security-definer functions set search_path = '' and always derive the user
-- from auth.uid(). No anonymous access is granted anywhere.
--
-- Safe to re-run: tables and indexes use if not exists, triggers and policies
-- are dropped before creation, and functions use create or replace. A failed
-- earlier run (for example ERROR 42830 on highlight_tags) can leave notes and
-- highlights committed; this file never drops tables or deletes rows, and it
-- creates the highlights (id, user_id) unique index before highlight_tags.
-- ---------------------------------------------------------------------------

-- 1. Notes -------------------------------------------------------------------

create table if not exists public.notes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  resource_id uuid references public.resources (id) on delete set null,
  collection_id uuid references public.collections (id) on delete set null,
  title text not null default 'Untitled note'
    constraint notes_title_check
    check (char_length(btrim(title)) between 1 and 200),
  content text not null default ''
    constraint notes_content_check
    check (char_length(content) <= 100000),
  is_pinned boolean not null default false,
  search_vector tsvector,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.notes is
  'Personal notes. Optional resource/collection links are cleared when the parent is deleted, so a note is never lost with its resource.';

create index if not exists notes_owner_updated_idx
  on public.notes (user_id, is_pinned desc, updated_at desc);
create index if not exists notes_owner_resource_idx
  on public.notes (user_id, resource_id)
  where resource_id is not null;
create index if not exists notes_owner_collection_idx
  on public.notes (user_id, collection_id)
  where collection_id is not null;
create index if not exists notes_search_idx
  on public.notes using gin (search_vector);

drop trigger if exists notes_set_updated_at on public.notes;
create trigger notes_set_updated_at
  before update on public.notes
  for each row execute function private.set_updated_at();

-- Keeps the full-text document in step with the title and content.
create or replace function private.notes_set_search_vector()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.search_vector := to_tsvector(
    'english',
    coalesce(new.title, '') || ' ' || coalesce(new.content, '')
  );
  return new;
end;
$$;

drop trigger if exists notes_search_vector on public.notes;
create trigger notes_search_vector
  before insert or update of title, content on public.notes
  for each row execute function private.notes_set_search_vector();

-- Notes keep their content when a resource or collection is deleted, so the
-- owner check cannot be a composite foreign key. This trigger enforces it.
create or replace function private.notes_validate_links()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.resource_id is not null then
    if not exists (
      select 1
      from public.resources r
      where r.id = new.resource_id
        and r.user_id = new.user_id
    ) then
      raise exception 'Linked resource does not belong to this user'
        using errcode = '42501';
    end if;
  end if;

  if new.collection_id is not null then
    if not exists (
      select 1
      from public.collections c
      where c.id = new.collection_id
        and c.user_id = new.user_id
    ) then
      raise exception 'Linked collection does not belong to this user'
        using errcode = '42501';
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists notes_validate_links on public.notes;
create trigger notes_validate_links
  before insert or update of resource_id, collection_id, user_id on public.notes
  for each row execute function private.notes_validate_links();

-- 2. Highlights --------------------------------------------------------------

create table if not exists public.highlights (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  resource_id uuid not null,
  text text not null
    constraint highlights_text_check
    check (char_length(btrim(text)) between 1 and 5000),
  annotation text
    constraint highlights_annotation_check
    check (annotation is null or char_length(annotation) <= 5000),
  color text not null default 'amber'
    constraint highlights_color_check
    check (color in ('amber', 'rose', 'sky', 'emerald', 'violet')),
  search_vector tsvector,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint highlights_resource_fkey
    foreign key (resource_id, user_id)
    references public.resources (id, user_id)
    on delete cascade
);

comment on table public.highlights is
  'Saved excerpts from a resource. Stored as user text; MindVault does not scrape or store page positions.';

-- Required by the composite foreign key from highlight_tags (highlight_id,
-- user_id). The primary key stays on id; this unique index makes (id, user_id)
-- a valid foreign-key target and keeps the same-user ownership rule.
create unique index if not exists highlights_id_user_id_uidx
  on public.highlights (id, user_id);

create index if not exists highlights_owner_created_idx
  on public.highlights (user_id, created_at desc);
create index if not exists highlights_owner_resource_idx
  on public.highlights (user_id, resource_id, created_at desc);
create index if not exists highlights_search_idx
  on public.highlights using gin (search_vector);

drop trigger if exists highlights_set_updated_at on public.highlights;
create trigger highlights_set_updated_at
  before update on public.highlights
  for each row execute function private.set_updated_at();

create or replace function private.highlights_set_search_vector()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.search_vector := to_tsvector(
    'english',
    coalesce(new.text, '') || ' ' || coalesce(new.annotation, '')
  );
  return new;
end;
$$;

drop trigger if exists highlights_search_vector on public.highlights;
create trigger highlights_search_vector
  before insert or update of text, annotation on public.highlights
  for each row execute function private.highlights_set_search_vector();

create table if not exists public.highlight_tags (
  highlight_id uuid not null,
  tag_id uuid not null,
  user_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (highlight_id, tag_id),
  constraint highlight_tags_highlight_fkey
    foreign key (highlight_id, user_id)
    references public.highlights (id, user_id)
    on delete cascade,
  constraint highlight_tags_tag_fkey
    foreign key (tag_id, user_id)
    references public.tags (id, user_id)
    on delete cascade
);

create index if not exists highlight_tags_owner_tag_idx
  on public.highlight_tags (user_id, tag_id);

-- 3. Reminders ---------------------------------------------------------------

create table if not exists public.resource_reminders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  resource_id uuid not null,
  title text not null
    constraint resource_reminders_title_check
    check (char_length(btrim(title)) between 1 and 200),
  description text
    constraint resource_reminders_description_check
    check (description is null or char_length(description) <= 2000),
  scheduled_at timestamptz not null,
  timezone text not null default 'UTC'
    constraint resource_reminders_timezone_check
    check (char_length(btrim(timezone)) between 1 and 64),
  status text not null default 'pending'
    constraint resource_reminders_status_check
    check (status in ('pending', 'completed')),
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint resource_reminders_resource_fkey
    foreign key (resource_id, user_id)
    references public.resources (id, user_id)
    on delete cascade,
  constraint resource_reminders_completed_check
    check ((status = 'completed') = (completed_at is not null))
);

comment on table public.resource_reminders is
  'In-app reminders for saved resources. No email or push delivery exists in Phase 7.';

create index if not exists resource_reminders_owner_schedule_idx
  on public.resource_reminders (user_id, status, scheduled_at asc);
create index if not exists resource_reminders_owner_resource_idx
  on public.resource_reminders (user_id, resource_id);

drop trigger if exists resource_reminders_set_updated_at on public.resource_reminders;
create trigger resource_reminders_set_updated_at
  before update on public.resource_reminders
  for each row execute function private.set_updated_at();

-- 4. Resource views (rediscovery signal) --------------------------------------

create table if not exists public.resource_views (
  resource_id uuid primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  last_viewed_at timestamptz not null default now(),
  view_count integer not null default 1
    constraint resource_views_count_check
    check (view_count >= 1),
  constraint resource_views_resource_fkey
    foreign key (resource_id, user_id)
    references public.resources (id, user_id)
    on delete cascade
);

comment on table public.resource_views is
  'Last genuine resource-detail view per resource. Written only by mark_resource_viewed, so opening a resource never changes resources.updated_at.';

create index if not exists resource_views_owner_idx
  on public.resource_views (user_id, last_viewed_at desc);

-- 5. Row Level Security ------------------------------------------------------

alter table public.notes enable row level security;
alter table public.highlights enable row level security;
alter table public.highlight_tags enable row level security;
alter table public.resource_reminders enable row level security;
alter table public.resource_views enable row level security;

revoke all on table public.notes from public, anon, authenticated, service_role;
revoke all on table public.highlights from public, anon, authenticated, service_role;
revoke all on table public.highlight_tags from public, anon, authenticated, service_role;
revoke all on table public.resource_reminders from public, anon, authenticated, service_role;
revoke all on table public.resource_views from public, anon, authenticated, service_role;

grant select, insert, update, delete on table public.notes to authenticated;
grant select, insert, update, delete on table public.highlights to authenticated;
grant select, insert, delete on table public.highlight_tags to authenticated;
grant select, insert, update, delete on table public.resource_reminders to authenticated;
grant select on table public.resource_views to authenticated;

drop policy if exists notes_select_own on public.notes;
create policy notes_select_own on public.notes
  for select to authenticated using (user_id = (select auth.uid()));

drop policy if exists notes_insert_own on public.notes;
create policy notes_insert_own on public.notes
  for insert to authenticated with check (user_id = (select auth.uid()));

drop policy if exists notes_update_own on public.notes;
create policy notes_update_own on public.notes
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

drop policy if exists notes_delete_own on public.notes;
create policy notes_delete_own on public.notes
  for delete to authenticated using (user_id = (select auth.uid()));

drop policy if exists highlights_select_own on public.highlights;
create policy highlights_select_own on public.highlights
  for select to authenticated using (user_id = (select auth.uid()));

drop policy if exists highlights_insert_own on public.highlights;
create policy highlights_insert_own on public.highlights
  for insert to authenticated with check (user_id = (select auth.uid()));

drop policy if exists highlights_update_own on public.highlights;
create policy highlights_update_own on public.highlights
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

drop policy if exists highlights_delete_own on public.highlights;
create policy highlights_delete_own on public.highlights
  for delete to authenticated using (user_id = (select auth.uid()));

drop policy if exists highlight_tags_select_own on public.highlight_tags;
create policy highlight_tags_select_own on public.highlight_tags
  for select to authenticated using (user_id = (select auth.uid()));

drop policy if exists highlight_tags_insert_own on public.highlight_tags;
create policy highlight_tags_insert_own on public.highlight_tags
  for insert to authenticated with check (user_id = (select auth.uid()));

drop policy if exists highlight_tags_delete_own on public.highlight_tags;
create policy highlight_tags_delete_own on public.highlight_tags
  for delete to authenticated using (user_id = (select auth.uid()));

drop policy if exists resource_reminders_select_own on public.resource_reminders;
create policy resource_reminders_select_own on public.resource_reminders
  for select to authenticated using (user_id = (select auth.uid()));

drop policy if exists resource_reminders_insert_own on public.resource_reminders;
create policy resource_reminders_insert_own on public.resource_reminders
  for insert to authenticated with check (user_id = (select auth.uid()));

drop policy if exists resource_reminders_update_own on public.resource_reminders;
create policy resource_reminders_update_own on public.resource_reminders
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

drop policy if exists resource_reminders_delete_own on public.resource_reminders;
create policy resource_reminders_delete_own on public.resource_reminders
  for delete to authenticated using (user_id = (select auth.uid()));

drop policy if exists resource_views_select_own on public.resource_views;
create policy resource_views_select_own on public.resource_views
  for select to authenticated using (user_id = (select auth.uid()));

-- 6. Authenticated helper: record a genuine detail view -----------------------

-- Writes are limited to one row per resource and are throttled to one update
-- per 30 minutes, so repeated renders cannot create write amplification.
create or replace function public.mark_resource_viewed(p_resource_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
begin
  if v_user_id is null or p_resource_id is null then
    return;
  end if;

  if not exists (
    select 1
    from public.resources r
    where r.id = p_resource_id
      and r.user_id = v_user_id
  ) then
    return;
  end if;

  insert into public.resource_views as v (resource_id, user_id, last_viewed_at, view_count)
  values (p_resource_id, v_user_id, now(), 1)
  on conflict (resource_id) do update
    set last_viewed_at = now(),
        view_count = v.view_count + 1
    where v.user_id = v_user_id
      and v.last_viewed_at < now() - interval '30 minutes';
end;
$$;

-- 7. Authenticated helper: rediscovery candidates ----------------------------

-- Deterministic per UTC day: the order seed includes the date, so the list is
-- stable while a user browses and rotates the next day. Archived resources and
-- resources opened in the last 14 days are excluded.
create or replace function public.rediscover_resources(p_limit integer default 12)
returns table (resource_id uuid, match_reason text)
language sql
stable
security definer
set search_path = ''
as $$
  select c.id as resource_id, c.reason as match_reason
  from (
    select r.id,
           case
             when v.last_viewed_at is null then 'never_opened'
             when r.is_favorite then 'favorite_not_revisited'
             else 'not_seen_recently'
           end::text as reason
    from public.resources r
    left join public.resource_views v
      on v.resource_id = r.id
     and v.user_id = auth.uid()
    where r.user_id = auth.uid()
      and r.status <> 'archived'
      and r.saved_at < now() - interval '14 days'
      and (v.last_viewed_at is null or v.last_viewed_at < now() - interval '14 days')
  ) c
  order by (c.reason = 'never_opened') desc,
           md5(c.id::text || to_char(now() at time zone 'utc', 'YYYY-MM-DD'))
  limit least(greatest(coalesce(p_limit, 12), 1), 24);
$$;

-- 8. Authenticated helper: related resources (recommendations) ----------------

-- Uses the active embedding space when the source resource has a ready vector.
-- Falls back to shared tags/collections/type when embeddings are unavailable.
-- The caller must own the source resource; other users' rows are never read.
create or replace function public.recommend_related_resources(
  p_resource_id uuid,
  p_provider text default null,
  p_model text default null,
  p_embedding_version smallint default null,
  p_limit integer default 6
)
returns table (recommended_resource_id uuid, match_reason text)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_limit integer := least(greatest(coalesce(p_limit, 6), 1), 12);
  v_source_embedding extensions.vector(768);
  v_seen uuid[];
  v_record record;
  v_found integer := 0;
begin
  if v_user_id is null or p_resource_id is null then
    return;
  end if;

  if not exists (
    select 1
    from public.resources r
    where r.id = p_resource_id
      and r.user_id = v_user_id
  ) then
    return;
  end if;

  v_seen := array[p_resource_id];

  if p_provider in ('google_gemini', 'nvidia_nemotron')
     and p_model is not null
     and p_embedding_version is not null then
    select e.embedding
      into v_source_embedding
      from public.resource_embeddings e
     where e.resource_id = p_resource_id
       and e.user_id = v_user_id
       and e.provider = p_provider
       and e.model = p_model
       and e.embedding_version = p_embedding_version
       and e.status = 'ready'
       and e.embedding is not null
     limit 1;

    if v_source_embedding is not null then
      for v_record in
        select r.id
        from public.resource_embeddings e
        join public.resources r
          on r.id = e.resource_id
         and r.user_id = v_user_id
        where e.user_id = v_user_id
          and e.provider = p_provider
          and e.model = p_model
          and e.embedding_version = p_embedding_version
          and e.status = 'ready'
          and e.embedding is not null
          and e.resource_id <> p_resource_id
          and r.status <> 'archived'
        order by e.embedding <=> v_source_embedding, r.id
        limit v_limit
      loop
        recommended_resource_id := v_record.id;
        match_reason := 'similar_content';
        return next;
        v_seen := array_append(v_seen, v_record.id);
        v_found := v_found + 1;
        exit when v_found >= v_limit;
      end loop;
    end if;
  end if;

  if v_found >= v_limit then
    return;
  end if;

  -- Metadata fallback: shared tags (weight 2), shared collections (weight 3)
  -- and the same resource type (weight 1). Always owner-scoped.
  for v_record in
    select s.id
    from (
      select r.id,
             (
               select count(*)
               from public.resource_tags rt
               where rt.resource_id = r.id
                 and rt.user_id = v_user_id
                 and rt.tag_id in (
                   select st.tag_id
                   from public.resource_tags st
                   where st.resource_id = p_resource_id
                     and st.user_id = v_user_id
                 )
             ) * 2
             + (
               select count(*)
               from public.resource_collections rc
               where rc.resource_id = r.id
                 and rc.user_id = v_user_id
                 and rc.collection_id in (
                   select sc.collection_id
                   from public.resource_collections sc
                   where sc.resource_id = p_resource_id
                     and sc.user_id = v_user_id
                 )
             ) * 3
             + case
                 when r.resource_type = (
                   select pr.resource_type
                   from public.resources pr
                   where pr.id = p_resource_id
                     and pr.user_id = v_user_id
                 ) then 1
                 else 0
               end as score
      from public.resources r
      where r.user_id = v_user_id
        and r.id <> p_resource_id
        and r.status <> 'archived'
        and not (r.id = any (v_seen))
    ) s
    where s.score > 0
    order by s.score desc, s.id
    limit (v_limit - v_found)
  loop
    recommended_resource_id := v_record.id;
    match_reason := 'shared_metadata';
    return next;
    v_found := v_found + 1;
  end loop;
end;
$$;

-- 9. Function privileges -----------------------------------------------------

revoke all on function private.notes_set_search_vector() from public, anon, authenticated, service_role;
revoke all on function private.highlights_set_search_vector() from public, anon, authenticated, service_role;
revoke all on function private.notes_validate_links() from public, anon, authenticated, service_role;
revoke all on function public.mark_resource_viewed(uuid) from public, anon, authenticated, service_role;
revoke all on function public.rediscover_resources(integer) from public, anon, authenticated, service_role;
revoke all on function public.recommend_related_resources(uuid, text, text, smallint, integer) from public, anon, authenticated, service_role;

grant execute on function public.mark_resource_viewed(uuid) to authenticated;
grant execute on function public.rediscover_resources(integer) to authenticated;
grant execute on function public.recommend_related_resources(uuid, text, text, smallint, integer) to authenticated;
