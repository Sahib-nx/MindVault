-- MindVault Phase 11 — intelligent rediscovery and personalized recommendations
-- ---------------------------------------------------------------------------
-- This migration extends the Phase 7 knowledge-workspace helpers without
-- changing any earlier migration.
--
-- 1. public.resource_feedback
--    Per-user, per-resource rediscovery state:
--      * dismissed_at  — hidden from rediscovery/recommendations until cleared
--                        (no UI writes NULL today; the column keeps the state
--                        explicit and future-proof).
--      * revisited_at  — the user marked a resource as revisited. It is hidden
--                        from rediscovery for 14 days, then returns naturally.
--    Feedback is separate from resources and resource_views. Dismissing or
--    marking revisited never edits, archives or deletes a resource and never
--    pretends a detail view happened.
--
-- 2. public.get_rediscovery_feed(p_section, p_limit, p_offset)
--    Bounded, owner-scoped, indexed sections:
--      * forgotten          — older saves not opened in 14 days
--      * recent_unexplored  — recently saved and never genuinely opened
--      * continue_learning  — resources marked in progress
--      * important          — favourites, marked-important rows, notes/highlights
--      * random             — date-seeded varied rediscovery
--    Every branch excludes archived rows, dismissed rows and recently revisited
--    rows. The order is deterministic for a UTC day and rotates the next day
--    where a date seed is used. Limits and offsets are clamped.
--
-- 3. public.recommend_related_resources(...)
--    Replaced (same signature) to suppress dismissed and recently revisited
--    candidates in both the embedding and metadata paths. No provider call is
--    made here and no cross-user rows are read.
--
-- Safe to re-run: tables/indexes use if not exists, triggers and policies are
-- dropped before creation, and functions use create or replace. There are no
-- destructive statements and no changes to older tables or migrations.
-- ---------------------------------------------------------------------------

-- 1. Rediscovery feedback -----------------------------------------------------

create table if not exists public.resource_feedback (
  user_id uuid not null references auth.users (id) on delete cascade,
  resource_id uuid not null,
  dismissed_at timestamptz,
  revisited_at timestamptz,
  updated_at timestamptz not null default now(),
  primary key (user_id, resource_id),
  constraint resource_feedback_resource_fkey
    foreign key (resource_id, user_id)
    references public.resources (id, user_id)
    on delete cascade,
  constraint resource_feedback_state_check
    check (dismissed_at is not null or revisited_at is not null)
);

comment on table public.resource_feedback is
  'Owner-scoped rediscovery dismiss/revisit state. Never modifies resources and never records a detail view.';

create index if not exists resource_feedback_dismissed_idx
  on public.resource_feedback (user_id)
  where dismissed_at is not null;
create index if not exists resource_feedback_revisited_idx
  on public.resource_feedback (user_id, revisited_at desc)
  where revisited_at is not null;

drop trigger if exists resource_feedback_set_updated_at on public.resource_feedback;
create trigger resource_feedback_set_updated_at
  before update on public.resource_feedback
  for each row execute function private.set_updated_at();

alter table public.resource_feedback enable row level security;

revoke all on table public.resource_feedback from public, anon, authenticated, service_role;
grant select, insert, update, delete on table public.resource_feedback to authenticated;

drop policy if exists resource_feedback_select_own on public.resource_feedback;
create policy resource_feedback_select_own on public.resource_feedback
  for select to authenticated using (user_id = (select auth.uid()));

drop policy if exists resource_feedback_insert_own on public.resource_feedback;
create policy resource_feedback_insert_own on public.resource_feedback
  for insert to authenticated with check (user_id = (select auth.uid()));

drop policy if exists resource_feedback_update_own on public.resource_feedback;
create policy resource_feedback_update_own on public.resource_feedback
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

drop policy if exists resource_feedback_delete_own on public.resource_feedback;
create policy resource_feedback_delete_own on public.resource_feedback
  for delete to authenticated using (user_id = (select auth.uid()));

-- 2. Sectioned rediscovery feed ----------------------------------------------

create or replace function public.get_rediscovery_feed(
  p_section text,
  p_limit integer default 6,
  p_offset integer default 0
)
returns table (resource_id uuid, match_reason text)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_limit integer := least(greatest(coalesce(p_limit, 6), 1), 24);
  v_offset integer := least(greatest(coalesce(p_offset, 0), 0), 200);
begin
  if v_user_id is null then
    return;
  end if;

  if p_section = 'forgotten' then
    return query
    select c.id, c.reason
    from (
      select r.id,
             case
               when v.last_viewed_at is null then 'never_opened'
               when r.is_favorite then 'favorite_not_revisited'
               else 'not_seen_recently'
             end::text as reason,
             v.last_viewed_at,
             r.is_favorite
      from public.resources r
      left join public.resource_views v
        on v.resource_id = r.id
       and v.user_id = v_user_id
      left join public.resource_feedback f
        on f.resource_id = r.id
       and f.user_id = v_user_id
      where r.user_id = v_user_id
        and r.status <> 'archived'
        and r.saved_at < now() - interval '14 days'
        and (v.last_viewed_at is null or v.last_viewed_at < now() - interval '14 days')
        and f.dismissed_at is null
        and (f.revisited_at is null or f.revisited_at <= now() - interval '14 days')
    ) c
    order by (c.last_viewed_at is null) desc,
             c.is_favorite desc,
             md5(c.id::text || to_char(now() at time zone 'utc', 'YYYY-MM-DD'))
    limit v_limit offset v_offset;
    return;
  end if;

  if p_section = 'recent_unexplored' then
    return query
    select r.id, 'recently_saved_unexplored'::text
    from public.resources r
    left join public.resource_views v
      on v.resource_id = r.id
     and v.user_id = v_user_id
    left join public.resource_feedback f
      on f.resource_id = r.id
     and f.user_id = v_user_id
    where r.user_id = v_user_id
      and r.status <> 'archived'
      and r.saved_at >= now() - interval '14 days'
      and v.last_viewed_at is null
      and f.dismissed_at is null
      and (f.revisited_at is null or f.revisited_at <= now() - interval '14 days')
    order by r.saved_at desc, r.id
    limit v_limit offset v_offset;
    return;
  end if;

  if p_section = 'continue_learning' then
    return query
    select r.id, 'continue_learning'::text
    from public.resources r
    left join public.resource_views v
      on v.resource_id = r.id
     and v.user_id = v_user_id
    left join public.resource_feedback f
      on f.resource_id = r.id
     and f.user_id = v_user_id
    where r.user_id = v_user_id
      and r.status = 'learning'
      and (v.last_viewed_at is null or v.last_viewed_at < now() - interval '1 day')
      and f.dismissed_at is null
      and (f.revisited_at is null or f.revisited_at <= now() - interval '14 days')
    order by v.last_viewed_at asc nulls first, r.updated_at desc, r.id
    limit v_limit offset v_offset;
    return;
  end if;

  if p_section = 'important' then
    return query
    select s.id, s.reason
    from (
      select r.id,
             case
               when r.is_important then 'marked_important'
               when r.is_favorite then 'favorite_knowledge'
               when exists (
                 select 1
                 from public.notes n
                 where n.user_id = v_user_id
                   and n.resource_id = r.id
               ) then 'has_notes'
               when exists (
                 select 1
                 from public.highlights h
                 where h.user_id = v_user_id
                   and h.resource_id = r.id
               ) then 'has_highlights'
               else 'important_knowledge'
             end::text as reason,
             r.is_important,
             r.is_favorite,
             exists (
               select 1
               from public.notes n
               where n.user_id = v_user_id
                 and n.resource_id = r.id
             ) as has_notes,
             exists (
               select 1
               from public.highlights h
               where h.user_id = v_user_id
                 and h.resource_id = r.id
             ) as has_highlights
      from public.resources r
      left join public.resource_views v
        on v.resource_id = r.id
       and v.user_id = v_user_id
      left join public.resource_feedback f
        on f.resource_id = r.id
       and f.user_id = v_user_id
      where r.user_id = v_user_id
        and r.status <> 'archived'
        and (
          r.is_important
          or r.is_favorite
          or exists (
            select 1
            from public.notes n
            where n.user_id = v_user_id
              and n.resource_id = r.id
          )
          or exists (
            select 1
            from public.highlights h
            where h.user_id = v_user_id
              and h.resource_id = r.id
          )
        )
        and (v.last_viewed_at is null or v.last_viewed_at < now() - interval '14 days')
        and f.dismissed_at is null
        and (f.revisited_at is null or f.revisited_at <= now() - interval '14 days')
    ) s
    order by s.is_important desc,
             s.is_favorite desc,
             s.has_notes desc,
             s.has_highlights desc,
             md5(s.id::text || to_char(now() at time zone 'utc', 'YYYY-MM-DD'))
    limit v_limit offset v_offset;
    return;
  end if;

  if p_section = 'random' then
    return query
    select r.id, 'varied_rediscovery'::text
    from public.resources r
    left join public.resource_views v
      on v.resource_id = r.id
     and v.user_id = v_user_id
    left join public.resource_feedback f
      on f.resource_id = r.id
     and f.user_id = v_user_id
    where r.user_id = v_user_id
      and r.status <> 'archived'
      and (v.last_viewed_at is null or v.last_viewed_at < now() - interval '3 days')
      and f.dismissed_at is null
      and (f.revisited_at is null or f.revisited_at <= now() - interval '14 days')
    order by md5(r.id::text || to_char(now() at time zone 'utc', 'YYYY-MM-DD') || ':random')
    limit v_limit offset v_offset;
    return;
  end if;
end;
$$;

-- 3. Related-resource recommendations ----------------------------------------
-- Replaces the corrective-hardening definition with the same contract, now
-- excluding resources the user dismissed or recently marked revisited.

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
          and not exists (
            select 1
            from public.resource_feedback f
            where f.user_id = v_user_id
              and f.resource_id = r.id
              and (
                f.dismissed_at is not null
                or (
                  f.revisited_at is not null
                  and f.revisited_at > now() - interval '14 days'
                )
              )
          )
        order by e.embedding operator(extensions.<=>) v_source_embedding, r.id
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
        and not exists (
          select 1
          from public.resource_feedback f
          where f.user_id = v_user_id
            and f.resource_id = r.id
            and (
              f.dismissed_at is not null
              or (
                f.revisited_at is not null
                and f.revisited_at > now() - interval '14 days'
              )
            )
        )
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

-- 4. Function privileges ------------------------------------------------------

revoke all on function public.get_rediscovery_feed(text, integer, integer) from public, anon, authenticated, service_role;
revoke all on function public.recommend_related_resources(uuid, text, text, smallint, integer) from public, anon, authenticated, service_role;

grant execute on function public.get_rediscovery_feed(text, integer, integer) to authenticated;
grant execute on function public.recommend_related_resources(uuid, text, text, smallint, integer) to authenticated;
