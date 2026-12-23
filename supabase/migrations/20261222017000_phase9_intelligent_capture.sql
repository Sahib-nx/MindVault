-- MindVault Phase 9 — Intelligent Capture & Autonomous AI Organization
-- ---------------------------------------------------------------------------
-- Adds:
-- 1. Capture and enrichment state on public.resources, including explicit
--    user-edit locks so background AI work never overwrites manual edits.
-- 2. Source markers on resource_tags and resource_collections so AI can add
--    and refresh its own links without deleting manual links.
-- 3. A durable enrichment job kind on the existing public.embedding_jobs
--    table (job_type = 'enrichment'), reusing the same lock, retry, stale-lock
--    recovery and service-role-only worker model as embeddings.
-- 4. Provider-scoped worker RPCs for claiming, recording extraction results,
--    completing and failing enrichment jobs, plus authenticated enqueue/retry
--    RPCs.
--
-- Design notes:
-- - Enrichment follows the user's active AI provider from user_settings and
--   the exact verified answer model for that provider. There is no implicit
--   Gemini fallback and no cross-provider pairing.
-- - Enrichment jobs use the existing (resource_id, provider, model,
--   embedding_version) unique key; the enrichment model identifiers are
--   distinct from both embedding model identifiers.
-- - AI output is validated in the server action/worker with Zod before it
--   reaches complete_enrichment_job. The database repeats type, length and
--   ownership checks as defense in depth.
-- - Manual tags/collections (source = 'manual') are never deleted by AI.
--   AI links (source = 'ai') are refreshed on each successful run.
-- - Failed enrichment never deletes a resource. Credential/configuration
--   failures leave the resource in waiting_for_ai so it can be retried after
--   the user configures an AI provider.
--
-- Safe to re-run: uses add column if not exists, drop constraint if exists,
-- create or replace functions, drop/create triggers and idempotent backfill.
-- ---------------------------------------------------------------------------

-- ===========================================================================
-- 1. Resource capture, extraction and enrichment state
-- ===========================================================================

alter table public.resources
  add column if not exists capture_source text not null default 'manual',
  add column if not exists title_locked boolean not null default false,
  add column if not exists description_locked boolean not null default false,
  add column if not exists type_locked boolean not null default false,
  add column if not exists tags_locked boolean not null default false,
  add column if not exists collections_locked boolean not null default false,
  add column if not exists extraction_status text not null default 'not_requested',
  add column if not exists extraction_error_code text,
  add column if not exists extracted_title text,
  add column if not exists extracted_description text,
  add column if not exists extracted_site_name text,
  add column if not exists extracted_text text,
  add column if not exists extraction_updated_at timestamptz,
  add column if not exists enrichment_status text not null default 'not_requested',
  add column if not exists enrichment_error_code text,
  add column if not exists enrichment_updated_at timestamptz;

alter table public.resources
  drop constraint if exists resources_capture_source_check;
alter table public.resources
  add constraint resources_capture_source_check
  check (capture_source in ('manual', 'quick_save', 'share_target', 'paste'));

alter table public.resources
  drop constraint if exists resources_extraction_status_check;
alter table public.resources
  add constraint resources_extraction_status_check
  check (
    extraction_status in ('not_requested', 'pending', 'processing', 'ready', 'failed', 'skipped')
  );

alter table public.resources
  drop constraint if exists resources_enrichment_status_check;
alter table public.resources
  add constraint resources_enrichment_status_check
  check (
    enrichment_status in ('not_requested', 'waiting_for_ai', 'queued', 'processing', 'ready', 'failed')
  );

alter table public.resources
  drop constraint if exists resources_extraction_error_code_check;
alter table public.resources
  add constraint resources_extraction_error_code_check
  check (
    extraction_error_code is null
    or (char_length(extraction_error_code) <= 64 and extraction_error_code ~ '^[a-z0-9_]+$')
  );

alter table public.resources
  drop constraint if exists resources_enrichment_error_code_check;
alter table public.resources
  add constraint resources_enrichment_error_code_check
  check (
    enrichment_error_code is null
    or (char_length(enrichment_error_code) <= 64 and enrichment_error_code ~ '^[a-z0-9_]+$')
  );

alter table public.resources
  drop constraint if exists resources_extracted_title_check;
alter table public.resources
  add constraint resources_extracted_title_check
  check (extracted_title is null or char_length(extracted_title) <= 500);

alter table public.resources
  drop constraint if exists resources_extracted_description_check;
alter table public.resources
  add constraint resources_extracted_description_check
  check (extracted_description is null or char_length(extracted_description) <= 5000);

alter table public.resources
  drop constraint if exists resources_extracted_site_name_check;
alter table public.resources
  add constraint resources_extracted_site_name_check
  check (extracted_site_name is null or char_length(extracted_site_name) <= 200);

alter table public.resources
  drop constraint if exists resources_extracted_text_check;
alter table public.resources
  add constraint resources_extracted_text_check
  check (extracted_text is null or char_length(extracted_text) <= 12000);

create index if not exists resources_user_enrichment_status_idx
  on public.resources (user_id, enrichment_status);

comment on column public.resources.capture_source is
  'How the resource was captured: manual form, quick save, PWA share target or paste.';
comment on column public.resources.title_locked is
  'True after the user supplies or edits the title; AI enrichment must not overwrite it.';
comment on column public.resources.description_locked is
  'True after the user supplies or edits the description; AI enrichment must not overwrite it.';
comment on column public.resources.type_locked is
  'True after the user selects or edits the type; AI enrichment must not overwrite it.';
comment on column public.resources.tags_locked is
  'True after the user edits tags; AI enrichment leaves tag links untouched.';
comment on column public.resources.collections_locked is
  'True after the user edits collections; AI enrichment leaves collection links untouched.';
comment on column public.resources.extraction_status is
  'Safe server-side page extraction state. Platform-limited pages are skipped without scraping.';
comment on column public.resources.enrichment_status is
  'Durable AI organization state: waiting_for_ai, queued, processing, ready or failed.';

-- ===========================================================================
-- 2. Manual vs AI link ownership
-- ===========================================================================

alter table public.resource_tags
  add column if not exists source text not null default 'manual';
alter table public.resource_collections
  add column if not exists source text not null default 'manual';

alter table public.resource_tags
  drop constraint if exists resource_tags_source_check;
alter table public.resource_tags
  add constraint resource_tags_source_check
  check (source in ('manual', 'ai'));

alter table public.resource_collections
  drop constraint if exists resource_collections_source_check;
alter table public.resource_collections
  add constraint resource_collections_source_check
  check (source in ('manual', 'ai'));

comment on column public.resource_tags.source is
  'manual links are user-owned and never deleted by AI; ai links are refreshed by enrichment.';
comment on column public.resource_collections.source is
  'manual links are user-owned and never deleted by AI; ai links are refreshed by enrichment.';

-- ===========================================================================
-- 3. Extend the durable embedding job table with enrichment jobs
-- ===========================================================================

alter table public.embedding_jobs
  add column if not exists job_type text not null default 'embedding';

alter table public.embedding_jobs
  drop constraint if exists embedding_jobs_job_type_check;
alter table public.embedding_jobs
  add constraint embedding_jobs_job_type_check
  check (job_type in ('embedding', 'enrichment'));

create index if not exists embedding_jobs_type_claim_idx
  on public.embedding_jobs (job_type, status, available_at);

comment on column public.embedding_jobs.job_type is
  'embedding for vector jobs; enrichment for autonomous AI metadata organization.';

-- ===========================================================================
-- 4. Provider/model validation and enrichment queue helpers
-- ===========================================================================

create or replace function private.is_supported_answer_model(
  p_provider text,
  p_model text
)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(
    p_provider is not null
    and p_model is not null
    and (
      (
        p_provider = 'google_gemini'
        and p_model = 'gemini-3.5-flash-lite'
      )
      or (
        p_provider = 'nvidia_nemotron'
        and p_model = 'nvidia/nemotron-3.5-lightning-30b-a3b'
      )
    ),
    false
  );
$$;

create or replace function private.active_answer_model(p_provider text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when p_provider = 'google_gemini' then 'gemini-3.5-flash-lite'
    when p_provider = 'nvidia_nemotron' then 'nvidia/nemotron-3.5-lightning-30b-a3b'
    else null
  end::text;
$$;

-- Whether the user has a stored credential row for the active provider. The
-- encrypted key itself is never read here; this only avoids queueing work for
-- a provider the user has not configured yet. The resource stays saved in
-- waiting_for_ai until a credential is saved or the user retries.
create or replace function private.user_has_ai_credential(
  p_user_id uuid,
  p_provider text
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.user_ai_credentials c
    where c.user_id = p_user_id
      and c.provider = p_provider
  );
$$;

-- A job may only run while its provider/model pair is still the owner's
-- active answer configuration. Old-provider work is discarded, never applied
-- on top of a newer provider's result.
create or replace function private.enrichment_job_provider_active(
  p_user_id uuid,
  p_provider text,
  p_model text
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    private.active_embedding_provider(p_user_id) = p_provider
    and private.active_answer_model(p_provider) = p_model,
    false
  );
$$;

-- Snapshot text used to deduplicate enrichment jobs. Only stored metadata is
-- included; no external page content is fetched by the database.
create or replace function private.resource_enrichment_content(p_resource_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select left(
    concat_ws(
      E'\n',
      'URL: ' || coalesce(r.original_url, ''),
      'Platform: ' || coalesce(r.platform, ''),
      'Type: ' || coalesce(r.resource_type, ''),
      'Title: ' || coalesce(r.title, ''),
      'Description: ' || coalesce(r.description, '')
    ),
    12000
  )
  from public.resources r
  where r.id = p_resource_id;
$$;

-- Queue or refresh one enrichment job for a resource/provider/model.
-- p_force is used only by explicit user retry. An active processing lock with
-- the same snapshot is never reset.
create or replace function private.queue_enrichment_for_resource(
  p_resource_id uuid,
  p_provider text,
  p_model text,
  p_force boolean default false
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid;
  v_content text;
  v_hash text;
begin
  if not private.is_supported_answer_model(p_provider, p_model) then
    return;
  end if;

  perform 1 from public.resources r where r.id = p_resource_id for update;
  select r.user_id into v_user_id from public.resources r where r.id = p_resource_id;
  if v_user_id is null then
    return;
  end if;

  v_content := private.resource_enrichment_content(p_resource_id);
  v_hash := private.resource_embedding_hash(v_content);

  insert into public.embedding_jobs as j (
    user_id,
    resource_id,
    provider,
    model,
    embedding_version,
    dimensions,
    content_hash,
    status,
    attempts,
    max_attempts,
    available_at,
    job_type
  )
  values (
    v_user_id,
    p_resource_id,
    p_provider,
    p_model,
    1,
    768,
    v_hash,
    'queued',
    0,
    3,
    now(),
    'enrichment'
  )
  on conflict (resource_id, provider, model, embedding_version) do update
    set user_id = excluded.user_id,
        dimensions = excluded.dimensions,
        content_hash = excluded.content_hash,
        status = 'queued',
        attempts = 0,
        available_at = now(),
        locked_at = null,
        locked_by = null,
        lock_token = null,
        lock_expires_at = null,
        last_error_code = null,
        last_error_at = null,
        completed_at = null,
        updated_at = now()
    where j.job_type = 'enrichment'
      and (
        (j.status = 'processing' and j.content_hash <> excluded.content_hash)
        or (
          j.status <> 'processing'
          and (
            p_force
            or j.content_hash <> excluded.content_hash
            or j.status in ('failed', 'completed')
          )
        )
      );
end;
$$;

-- Queue enrichment for new resources automatically. No active provider means
-- the resource is saved normally in waiting_for_ai (never lost, never sent to
-- a default provider).
create or replace function private.resources_queue_enrichment_after_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_provider text;
  v_model text;
begin
  v_provider := private.active_embedding_provider(new.user_id);
  v_model := private.active_answer_model(v_provider);

  if v_provider is null or v_model is null then
    update public.resources r
       set enrichment_status = 'waiting_for_ai',
           enrichment_error_code = 'provider_missing',
           enrichment_updated_at = now()
     where r.id = new.id;
    return new;
  end if;

  if not private.user_has_ai_credential(new.user_id, v_provider) then
    update public.resources r
       set enrichment_status = 'waiting_for_ai',
           enrichment_error_code = 'credential_missing',
           enrichment_updated_at = now()
     where r.id = new.id;
    return new;
  end if;

  update public.resources r
     set enrichment_status = 'queued',
         enrichment_error_code = null,
         extraction_status = case
           when r.extraction_status in ('not_requested', 'failed') then 'pending'
           else r.extraction_status
         end,
         enrichment_updated_at = now()
   where r.id = new.id;

  perform private.queue_enrichment_for_resource(new.id, v_provider, v_model, false);
  return new;
end;
$$;

drop trigger if exists resources_queue_enrichment_after_insert on public.resources;
create trigger resources_queue_enrichment_after_insert
  after insert on public.resources
  for each row execute function private.resources_queue_enrichment_after_insert();

-- ===========================================================================
-- 5. AI link application helpers (manual links are never touched)
-- ===========================================================================

create or replace function private.apply_enrichment_tags(
  p_resource_id uuid,
  p_user_id uuid,
  p_tags jsonb
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_item text;
  v_name text;
  v_tag_id uuid;
  v_manual_count integer;
  v_remaining integer;
  v_added integer := 0;
  v_new_count integer := 0;
  v_seen text[] := array[]::text[];
  v_items jsonb;
begin
  delete from public.resource_tags rt
   where rt.resource_id = p_resource_id
     and rt.user_id = p_user_id
     and rt.source = 'ai';

  select count(*)
    into v_manual_count
    from public.resource_tags rt
   where rt.resource_id = p_resource_id
     and rt.user_id = p_user_id
     and rt.source = 'manual';

  v_remaining := greatest(0, 8 - v_manual_count);
  if v_remaining = 0 then
    return;
  end if;

  v_items := case
    when p_tags is not null and jsonb_typeof(p_tags) = 'array' then p_tags
    else '[]'::jsonb
  end;

  for v_item in
    select value
    from jsonb_array_elements_text(v_items)
    limit 24
  loop
    exit when v_added >= v_remaining;

    v_name := lower(
      btrim(
        left(
          btrim(
            regexp_replace(
              regexp_replace(coalesce(v_item, ''), '^#+', ''),
              '[[:space:]]+',
              ' ',
              'g'
            )
          ),
          50
        )
      )
    );
    if v_name = '' then
      continue;
    end if;
    if v_name = any(v_seen) then
      continue;
    end if;
    v_seen := array_append(v_seen, v_name);

    v_tag_id := null;
    select t.id
      into v_tag_id
      from public.tags t
     where t.user_id = p_user_id
       and lower(btrim(t.name)) = v_name
     limit 1;

    if v_tag_id is null then
      -- Avoid tag proliferation: reuse existing tags freely, but create at
      -- most two new tags in one enrichment run.
      if v_new_count >= 2 then
        continue;
      end if;
      insert into public.tags (user_id, name)
      values (p_user_id, v_name)
      on conflict do nothing
      returning id into v_tag_id;
      if v_tag_id is null then
        select t.id
          into v_tag_id
          from public.tags t
         where t.user_id = p_user_id
           and lower(btrim(t.name)) = v_name
         limit 1;
      end if;
      if v_tag_id is null then
        continue;
      end if;
      v_new_count := v_new_count + 1;
    end if;

    insert into public.resource_tags (resource_id, tag_id, user_id, source)
    values (p_resource_id, v_tag_id, p_user_id, 'ai')
    on conflict (resource_id, tag_id) do nothing;
    if found then
      v_added := v_added + 1;
    end if;
  end loop;
end;
$$;

create or replace function private.apply_enrichment_collection(
  p_resource_id uuid,
  p_user_id uuid,
  p_collection_id uuid,
  p_new_name text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_collection_id uuid;
  v_name text;
  v_count integer;
begin
  -- Serialize collection creation per user so concurrent enrichment runs for
  -- two resources cannot both create the same new collection name.
  perform pg_advisory_xact_lock(
    hashtextextended('mindvault-enrichment-collection:' || p_user_id::text, 0)
  );

  delete from public.resource_collections rc
   where rc.resource_id = p_resource_id
     and rc.user_id = p_user_id
     and rc.source = 'ai';

  if p_collection_id is not null then
    select c.id
      into v_collection_id
      from public.collections c
     where c.id = p_collection_id
       and c.user_id = p_user_id
     limit 1;
    if v_collection_id is not null then
      insert into public.resource_collections (resource_id, collection_id, user_id, source)
      values (p_resource_id, v_collection_id, p_user_id, 'ai')
      on conflict (resource_id, collection_id) do nothing;
      return;
    end if;
  end if;

  v_name := left(
    btrim(
      regexp_replace(coalesce(p_new_name, ''), '[[:space:]]+', ' ', 'g')
    ),
    80
  );
  if v_name = '' then
    return;
  end if;

  select c.id
    into v_collection_id
    from public.collections c
   where c.user_id = p_user_id
     and lower(btrim(c.name)) = lower(v_name)
   limit 1;

  if v_collection_id is null then
    -- Avoid collection proliferation: at most one new collection per run and
    -- never beyond a reasonable per-user ceiling.
    select count(*)
      into v_count
      from public.collections c
     where c.user_id = p_user_id;
    if v_count >= 50 then
      return;
    end if;
    insert into public.collections (user_id, name, icon, color)
    values (p_user_id, v_name, 'sparkles', 'indigo')
    returning id into v_collection_id;
  end if;

  insert into public.resource_collections (resource_id, collection_id, user_id, source)
  values (p_resource_id, v_collection_id, p_user_id, 'ai')
  on conflict (resource_id, collection_id) do nothing;
end;
$$;

-- ===========================================================================
-- 6. Enrichment worker RPCs (service-role only)
-- ===========================================================================

create or replace function public.claim_enrichment_jobs(
  p_worker_id text,
  p_limit integer default 5,
  p_user_id uuid default null,
  p_provider text default null
)
returns table (
  job_id uuid,
  user_id uuid,
  resource_id uuid,
  provider text,
  model text,
  content_hash text,
  attempt smallint,
  max_attempts smallint,
  lock_token uuid,
  original_url text,
  platform text,
  resource_type text,
  title text,
  description text,
  extraction_status text,
  extracted_title text,
  extracted_description text,
  extracted_site_name text,
  extracted_text text,
  tags text[],
  collections jsonb,
  title_locked boolean,
  description_locked boolean,
  type_locked boolean,
  tags_locked boolean,
  collections_locked boolean
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_limit integer := least(greatest(coalesce(p_limit, 5), 1), 10);
  v_worker_id text := left(coalesce(nullif(btrim(p_worker_id), ''), 'worker'), 120);
  v_provider text := case
    when p_provider in ('google_gemini', 'nvidia_nemotron') then p_provider
    else null
  end;
  v_stale record;
begin
  if p_user_id is not null and v_provider is null then
    return;
  end if;

  -- Recover expired enrichment locks before claiming new work.
  for v_stale in
    select j.id, j.user_id, j.resource_id, j.provider, j.model,
           j.attempts, j.max_attempts
      from public.embedding_jobs j
     where j.job_type = 'enrichment'
       and j.status = 'processing'
       and j.lock_expires_at is not null
       and j.lock_expires_at < now()
       and (p_user_id is null or j.user_id = p_user_id)
       and (v_provider is null or j.provider = v_provider)
     order by j.lock_expires_at asc
     limit 100
     for update skip locked
  loop
    if not private.enrichment_job_provider_active(
      v_stale.user_id,
      v_stale.provider,
      v_stale.model
    ) then
      -- The owner switched providers while this job was running. Discard the
      -- old-provider work without touching the resource's current status.
      update public.embedding_jobs j
         set status = 'failed',
             locked_at = null,
             locked_by = null,
             lock_token = null,
             lock_expires_at = null,
             last_error_code = 'provider_changed',
             last_error_at = now(),
             updated_at = now()
       where j.id = v_stale.id;
    elsif v_stale.attempts >= v_stale.max_attempts then
      update public.embedding_jobs j
         set status = 'failed',
             locked_at = null,
             locked_by = null,
             lock_token = null,
             lock_expires_at = null,
             last_error_code = 'stale_lock',
             last_error_at = now(),
             updated_at = now()
       where j.id = v_stale.id;

      update public.resources r
         set enrichment_status = 'failed',
             enrichment_error_code = 'stale_lock',
             enrichment_updated_at = now()
       where r.id = v_stale.resource_id
         and r.user_id = v_stale.user_id;
    else
      update public.embedding_jobs j
         set status = 'queued',
             available_at = now(),
             locked_at = null,
             locked_by = null,
             lock_token = null,
             lock_expires_at = null,
             last_error_code = 'stale_lock',
             last_error_at = now(),
             updated_at = now()
       where j.id = v_stale.id;

      update public.resources r
         set enrichment_status = 'queued',
             enrichment_error_code = 'stale_lock',
             enrichment_updated_at = now()
       where r.id = v_stale.resource_id
         and r.user_id = v_stale.user_id;
    end if;
  end loop;

  return query
  with claimable as (
    select j.id
      from public.embedding_jobs j
     where j.job_type = 'enrichment'
       and j.status = 'queued'
       and j.available_at <= now()
       and j.attempts < j.max_attempts
       and (p_user_id is null or j.user_id = p_user_id)
       and (v_provider is null or j.provider = v_provider)
       and private.enrichment_job_provider_active(j.user_id, j.provider, j.model)
     order by j.available_at asc, j.created_at asc
     limit v_limit
     for update skip locked
  ),
  claimed as (
    update public.embedding_jobs j
       set status = 'processing',
           attempts = j.attempts + 1,
           locked_at = now(),
           locked_by = v_worker_id,
           lock_token = gen_random_uuid(),
           lock_expires_at = now() + interval '5 minutes',
           updated_at = now()
     where j.id in (select c.id from claimable c)
    returning j.id, j.user_id, j.resource_id, j.provider, j.model,
              j.content_hash, j.attempts, j.max_attempts, j.lock_token
  ),
  resource_update as (
    update public.resources r
       set enrichment_status = 'processing',
           enrichment_error_code = null,
           extraction_status = case
             when r.extraction_status = 'pending' then 'processing'
             else r.extraction_status
           end,
           enrichment_updated_at = now()
     where r.id in (select c.resource_id from claimed c)
    returning r.id
  )
  select c.id,
         c.user_id,
         c.resource_id,
         c.provider,
         c.model,
         c.content_hash,
         c.attempts,
         c.max_attempts,
         c.lock_token,
         r.original_url,
         coalesce(r.platform, ''),
         r.resource_type,
         coalesce(r.title, ''),
         coalesce(r.description, ''),
         r.extraction_status,
         coalesce(r.extracted_title, ''),
         coalesce(r.extracted_description, ''),
         coalesce(r.extracted_site_name, ''),
         coalesce(r.extracted_text, ''),
         coalesce(
           (
             select array_agg(t.name order by t.name)
               from public.resource_tags rt
               join public.tags t on t.id = rt.tag_id and t.user_id = rt.user_id
              where rt.resource_id = r.id
           ),
           array[]::text[]
         ),
         coalesce(
           (
             select jsonb_agg(
               jsonb_build_object('id', col.id, 'name', col.name)
               order by col.name
             )
               from public.resource_collections rc
               join public.collections col on col.id = rc.collection_id and col.user_id = rc.user_id
              where rc.resource_id = r.id
           ),
           '[]'::jsonb
         ),
         r.title_locked,
         r.description_locked,
         r.type_locked,
         r.tags_locked,
         r.collections_locked
    from claimed c
    join public.resources r on r.id = c.resource_id and r.user_id = c.user_id;
end;
$$;

create or replace function public.record_enrichment_extraction(
  p_job_id uuid,
  p_lock_token uuid,
  p_status text,
  p_error_code text,
  p_title text,
  p_description text,
  p_site_name text,
  p_text text
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_job public.embedding_jobs%rowtype;
  v_status text := case
    when p_status in ('ready', 'skipped', 'failed') then p_status
    else 'failed'
  end;
  v_code text := nullif(left(btrim(coalesce(p_error_code, '')), 64), '');
begin
  if v_code is not null and v_code !~ '^[a-z0-9_]+$' then
    v_code := 'unknown_error';
  end if;

  select *
    into v_job
    from public.embedding_jobs j
   where j.id = p_job_id
   for update;

  if not found
     or v_job.job_type <> 'enrichment'
     or v_job.status <> 'processing'
     or v_job.lock_token is distinct from p_lock_token then
    return 'ignored';
  end if;

  if not private.enrichment_job_provider_active(v_job.user_id, v_job.provider, v_job.model) then
    update public.embedding_jobs j
       set status = 'failed',
           locked_at = null,
           locked_by = null,
           lock_token = null,
           lock_expires_at = null,
           last_error_code = 'provider_changed',
           last_error_at = now(),
           updated_at = now()
     where j.id = p_job_id;
    return 'ignored';
  end if;

  update public.resources r
     set extraction_status = v_status,
         extraction_error_code = case when v_status = 'ready' then null else v_code end,
         extracted_title = case
           when v_status = 'ready' then nullif(left(btrim(coalesce(p_title, '')), 500), '')
           else r.extracted_title
         end,
         extracted_description = case
           when v_status = 'ready' then nullif(left(btrim(coalesce(p_description, '')), 5000), '')
           else r.extracted_description
         end,
         extracted_site_name = case
           when v_status = 'ready' then nullif(left(btrim(coalesce(p_site_name, '')), 200), '')
           else r.extracted_site_name
         end,
         extracted_text = case
           when v_status = 'ready' then nullif(left(btrim(coalesce(p_text, '')), 12000), '')
           else r.extracted_text
         end,
         extraction_updated_at = now(),
         enrichment_status = 'processing',
         enrichment_updated_at = now()
   where r.id = v_job.resource_id
     and r.user_id = v_job.user_id;

  return 'recorded';
end;
$$;

create or replace function public.complete_enrichment_job(
  p_job_id uuid,
  p_lock_token uuid,
  p_result jsonb
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_job public.embedding_jobs%rowtype;
  v_resource public.resources%rowtype;
  v_current_hash text;
  v_summary text;
  v_title text;
  v_description text;
  v_type text;
  v_collection_id uuid;
  v_new_collection text;
begin
  select *
    into v_job
    from public.embedding_jobs j
   where j.id = p_job_id
   for update;

  if not found
     or v_job.job_type <> 'enrichment'
     or v_job.status <> 'processing'
     or v_job.lock_token is distinct from p_lock_token then
    return 'ignored';
  end if;

  if not private.enrichment_job_provider_active(v_job.user_id, v_job.provider, v_job.model) then
    update public.embedding_jobs j
       set status = 'failed',
           locked_at = null,
           locked_by = null,
           lock_token = null,
           lock_expires_at = null,
           last_error_code = 'provider_changed',
           last_error_at = now(),
           updated_at = now()
     where j.id = p_job_id;
    return 'ignored';
  end if;

  select *
    into v_resource
    from public.resources r
   where r.id = v_job.resource_id
     and r.user_id = v_job.user_id
   for update;

  if not found then
    update public.embedding_jobs j
       set status = 'failed',
           locked_at = null,
           locked_by = null,
           lock_token = null,
           lock_expires_at = null,
           last_error_code = 'resource_missing',
           last_error_at = now(),
           updated_at = now()
     where j.id = p_job_id;
    return 'failed';
  end if;

  -- Resource metadata changed while the provider call was running. Requeue
  -- with the current snapshot instead of applying stale AI output.
  v_current_hash := private.resource_embedding_hash(
    private.resource_enrichment_content(v_job.resource_id)
  );
  if v_current_hash is distinct from v_job.content_hash then
    update public.embedding_jobs j
       set status = 'queued',
           content_hash = v_current_hash,
           attempts = 0,
           available_at = now(),
           locked_at = null,
           locked_by = null,
           lock_token = null,
           lock_expires_at = null,
           last_error_code = 'content_changed',
           last_error_at = now(),
           updated_at = now()
     where j.id = p_job_id;

    update public.resources r
       set enrichment_status = 'queued',
           enrichment_error_code = null,
           enrichment_updated_at = now()
     where r.id = v_job.resource_id
       and r.user_id = v_job.user_id;

    return 'requeued';
  end if;

  if p_result is null or jsonb_typeof(p_result) <> 'object' then
    return public.fail_enrichment_job(p_job_id, p_lock_token, 'malformed_response');
  end if;

  v_summary := left(btrim(coalesce(p_result ->> 'summary', '')), 2000);
  if v_summary = '' then
    return public.fail_enrichment_job(p_job_id, p_lock_token, 'malformed_response');
  end if;

  v_title := nullif(left(btrim(coalesce(p_result ->> 'title', '')), 500), '');
  v_description := nullif(left(btrim(coalesce(p_result ->> 'description', '')), 5000), '');
  v_type := p_result ->> 'type';
  if v_type is null or v_type not in ('video', 'reel', 'article', 'pdf', 'book', 'course') then
    v_type := null;
  end if;

  update public.resources r
     set ai_summary = v_summary,
         title = case
           when not r.title_locked and v_title is not null then v_title
           else r.title
         end,
         description = case
           when not r.description_locked and v_description is not null then v_description
           else r.description
         end,
         resource_type = case
           when not r.type_locked and v_type is not null then v_type
           else r.resource_type
         end,
         enrichment_status = 'ready',
         enrichment_error_code = null,
         enrichment_updated_at = now()
   where r.id = v_job.resource_id
     and r.user_id = v_job.user_id;

  if not v_resource.tags_locked then
    perform private.apply_enrichment_tags(
      v_job.resource_id,
      v_job.user_id,
      p_result -> 'tags'
    );
  end if;

  if not v_resource.collections_locked then
    begin
      v_collection_id := nullif(p_result ->> 'collection_id', '')::uuid;
    exception
      when others then
        v_collection_id := null;
    end;
    v_new_collection := left(btrim(coalesce(p_result ->> 'new_collection_name', '')), 80);
    perform private.apply_enrichment_collection(
      v_job.resource_id,
      v_job.user_id,
      v_collection_id,
      v_new_collection
    );
  end if;

  update public.embedding_jobs j
     set status = 'completed',
         completed_at = now(),
         locked_at = null,
         locked_by = null,
         lock_token = null,
         lock_expires_at = null,
         last_error_code = null,
         last_error_at = null,
         updated_at = now()
   where j.id = p_job_id;

  return 'completed';
end;
$$;

create or replace function public.fail_enrichment_job(
  p_job_id uuid,
  p_lock_token uuid,
  p_error_code text
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_job public.embedding_jobs%rowtype;
  v_code text := left(coalesce(nullif(btrim(p_error_code), ''), 'unknown_error'), 64);
  v_non_retryable constant text[] := array[
    'invalid_api_key',
    'insufficient_permissions',
    'model_unavailable',
    'unsupported_model',
    'invalid_request',
    'credential_missing',
    'missing_encryption_key',
    'invalid_encryption_key',
    'credential_decryption_failed'
  ];
  v_waiting constant text[] := array[
    'credential_missing',
    'missing_encryption_key',
    'invalid_encryption_key',
    'credential_decryption_failed',
    'invalid_api_key',
    'insufficient_permissions',
    'model_unavailable',
    'unsupported_model'
  ];
  v_should_retry boolean;
begin
  if v_code !~ '^[a-z0-9_]+$' then
    v_code := 'unknown_error';
  end if;

  select *
    into v_job
    from public.embedding_jobs j
   where j.id = p_job_id
   for update;

  if not found
     or v_job.job_type <> 'enrichment'
     or v_job.status <> 'processing'
     or v_job.lock_token is distinct from p_lock_token then
    return 'ignored';
  end if;

  if not private.enrichment_job_provider_active(v_job.user_id, v_job.provider, v_job.model) then
    update public.embedding_jobs j
       set status = 'failed',
           locked_at = null,
           locked_by = null,
           lock_token = null,
           lock_expires_at = null,
           last_error_code = 'provider_changed',
           last_error_at = now(),
           updated_at = now()
     where j.id = p_job_id;
    return 'ignored';
  end if;

  v_should_retry := v_job.attempts < v_job.max_attempts
    and not (v_code = any(v_non_retryable));

  if v_should_retry then
    update public.embedding_jobs j
       set status = 'queued',
           available_at = now() + make_interval(secs => least(300, 30 * greatest(j.attempts, 1))),
           locked_at = null,
           locked_by = null,
           lock_token = null,
           lock_expires_at = null,
           last_error_code = v_code,
           last_error_at = now(),
           updated_at = now()
     where j.id = p_job_id;

    update public.resources r
       set enrichment_status = 'queued',
           enrichment_error_code = v_code,
           enrichment_updated_at = now()
     where r.id = v_job.resource_id
       and r.user_id = v_job.user_id;

    return 'retrying';
  end if;

  update public.embedding_jobs j
     set status = 'failed',
         locked_at = null,
         locked_by = null,
         lock_token = null,
         lock_expires_at = null,
         last_error_code = v_code,
         last_error_at = now(),
         updated_at = now()
   where j.id = p_job_id;

  update public.resources r
     set enrichment_status = case
           when v_code = any(v_waiting) then 'waiting_for_ai'
           else 'failed'
         end,
         enrichment_error_code = v_code,
         enrichment_updated_at = now()
   where r.id = v_job.resource_id
     and r.user_id = v_job.user_id;

  return 'failed';
end;
$$;

create or replace function public.mark_enrichment_waiting_for_user(
  p_user_id uuid,
  p_provider text default null,
  p_error_code text default 'credential_missing'
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_code text := case
    when p_error_code in (
      'provider_missing',
      'credential_missing',
      'missing_encryption_key',
      'invalid_encryption_key',
      'credential_decryption_failed',
      'invalid_api_key',
      'insufficient_permissions',
      'model_unavailable',
      'unsupported_model'
    ) then p_error_code
    else 'credential_missing'
  end;
  v_count integer := 0;
begin
  update public.resources r
     set enrichment_status = 'waiting_for_ai',
         enrichment_error_code = v_code,
         enrichment_updated_at = now()
   where r.user_id = p_user_id
     and r.enrichment_status = 'queued';

  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- ===========================================================================
-- 7. Authenticated enqueue/retry RPCs
-- ===========================================================================

create or replace function public.enqueue_my_resource_enrichment(p_resource_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_provider text;
  v_model text;
begin
  if v_user_id is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;

  perform 1
    from public.resources r
   where r.id = p_resource_id
     and r.user_id = v_user_id
   for update;

  if not found then
    return 'not_found';
  end if;

  v_provider := private.active_embedding_provider(v_user_id);
  v_model := private.active_answer_model(v_provider);

  if v_provider is null or v_model is null then
    update public.resources r
       set enrichment_status = 'waiting_for_ai',
           enrichment_error_code = 'provider_missing',
           enrichment_updated_at = now()
     where r.id = p_resource_id
       and r.user_id = v_user_id;
    return 'waiting_for_ai';
  end if;

  if not private.user_has_ai_credential(v_user_id, v_provider) then
    update public.resources r
       set enrichment_status = 'waiting_for_ai',
           enrichment_error_code = 'credential_missing',
           enrichment_updated_at = now()
     where r.id = p_resource_id
       and r.user_id = v_user_id;
    return 'waiting_for_ai';
  end if;

  -- Old-provider queued work for this resource is obsolete now.
  update public.embedding_jobs j
     set status = 'failed',
         locked_at = null,
         locked_by = null,
         lock_token = null,
         lock_expires_at = null,
         last_error_code = 'provider_changed',
         last_error_at = now(),
         updated_at = now()
   where j.resource_id = p_resource_id
     and j.user_id = v_user_id
     and j.job_type = 'enrichment'
     and j.status = 'queued'
     and (j.provider <> v_provider or j.model <> v_model);

  update public.resources r
     set enrichment_status = 'queued',
         enrichment_error_code = null,
         enrichment_updated_at = now(),
         extraction_status = case
           when r.extraction_status in ('not_requested', 'failed') then 'pending'
           else r.extraction_status
         end
   where r.id = p_resource_id
     and r.user_id = v_user_id;

  perform private.queue_enrichment_for_resource(
    p_resource_id,
    v_provider,
    v_model,
    true
  );
  return 'queued';
end;
$$;

create or replace function public.enqueue_my_enrichment_jobs()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_provider text;
  v_model text;
  v_resource record;
  v_count integer := 0;
begin
  if v_user_id is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;

  v_provider := private.active_embedding_provider(v_user_id);
  v_model := private.active_answer_model(v_provider);

  if v_provider is null or v_model is null then
    -- No active provider: cancel queued enrichment work and leave unfinished
    -- resources in the clear waiting_for_ai state.
    update public.embedding_jobs j
       set status = 'failed',
           locked_at = null,
           locked_by = null,
           lock_token = null,
           lock_expires_at = null,
           last_error_code = 'provider_changed',
           last_error_at = now(),
           updated_at = now()
     where j.user_id = v_user_id
       and j.job_type = 'enrichment'
       and j.status = 'queued';

    update public.resources r
       set enrichment_status = 'waiting_for_ai',
           enrichment_error_code = 'provider_missing',
           enrichment_updated_at = now()
     where r.user_id = v_user_id
       and r.enrichment_status in ('not_requested', 'waiting_for_ai', 'queued', 'processing', 'failed');

    return 0;
  end if;

  if not private.user_has_ai_credential(v_user_id, v_provider) then
    -- The active provider has no saved key yet. Old-provider queued work is
    -- obsolete; resources that have not completed enrichment with the active
    -- provider wait for a credential without making any provider call.
    update public.embedding_jobs j
       set status = 'failed',
           locked_at = null,
           locked_by = null,
           lock_token = null,
           lock_expires_at = null,
           last_error_code = 'provider_changed',
           last_error_at = now(),
           updated_at = now()
     where j.user_id = v_user_id
       and j.job_type = 'enrichment'
       and j.status = 'queued'
       and (j.provider <> v_provider or j.model <> v_model);

    update public.resources r
       set enrichment_status = 'waiting_for_ai',
           enrichment_error_code = 'credential_missing',
           enrichment_updated_at = now()
     where r.user_id = v_user_id
       and not (
         r.enrichment_status = 'ready'
         and exists (
           select 1
             from public.embedding_jobs j
            where j.resource_id = r.id
              and j.user_id = v_user_id
              and j.job_type = 'enrichment'
              and j.provider = v_provider
              and j.model = v_model
              and j.status = 'completed'
         )
       );

    return 0;
  end if;

  -- Discard obsolete queued jobs from another provider. In-flight old jobs are
  -- handled safely by the worker RPCs (provider_changed) and never applied.
  update public.embedding_jobs j
     set status = 'failed',
         locked_at = null,
         locked_by = null,
         lock_token = null,
         lock_expires_at = null,
         last_error_code = 'provider_changed',
         last_error_at = now(),
         updated_at = now()
   where j.user_id = v_user_id
     and j.job_type = 'enrichment'
     and j.status = 'queued'
     and (j.provider <> v_provider or j.model <> v_model);

  for v_resource in
    select
      r.id,
      r.enrichment_status,
      exists (
        select 1
          from public.embedding_jobs j
         where j.resource_id = r.id
           and j.user_id = v_user_id
           and j.job_type = 'enrichment'
           and j.provider = v_provider
           and j.model = v_model
           and j.status = 'completed'
      ) as has_completed,
      exists (
        select 1
          from public.embedding_jobs j
         where j.resource_id = r.id
           and j.user_id = v_user_id
           and j.job_type = 'enrichment'
           and j.provider = v_provider
           and j.model = v_model
           and j.status in ('queued', 'processing')
      ) as has_active,
      exists (
        select 1
          from public.embedding_jobs j
         where j.resource_id = r.id
           and j.user_id = v_user_id
           and j.job_type = 'enrichment'
           and j.provider = v_provider
           and j.model = v_model
           and j.status = 'processing'
      ) as has_processing
      from public.resources r
     where r.user_id = v_user_id
       and not (
         r.enrichment_status = 'ready'
         and exists (
           select 1
             from public.embedding_jobs j
            where j.resource_id = r.id
              and j.user_id = v_user_id
              and j.job_type = 'enrichment'
              and j.provider = v_provider
              and j.model = v_model
              and j.status = 'completed'
         )
       )
     order by r.id
  loop
    if v_resource.has_active then
      update public.resources r
         set enrichment_status = case
               when v_resource.has_processing then 'processing'
               else 'queued'
             end,
             enrichment_error_code = null,
             enrichment_updated_at = now(),
             extraction_status = case
               when r.extraction_status in ('not_requested', 'failed') then 'pending'
               else r.extraction_status
             end
       where r.id = v_resource.id
         and r.user_id = v_user_id;
      v_count := v_count + 1;
      continue;
    end if;

    update public.resources r
       set enrichment_status = 'queued',
           enrichment_error_code = null,
           enrichment_updated_at = now(),
           extraction_status = case
             when r.extraction_status in ('not_requested', 'failed') then 'pending'
             else r.extraction_status
           end
     where r.id = v_resource.id
       and r.user_id = v_user_id;

    perform private.queue_enrichment_for_resource(
      v_resource.id,
      v_provider,
      v_model,
      v_resource.has_completed
    );
    v_count := v_count + 1;
  end loop;

  return v_count;
end;
$$;

-- ===========================================================================
-- 8. Keep embedding claims isolated from enrichment jobs
-- ===========================================================================

create or replace function public.claim_embedding_jobs(
  p_worker_id text,
  p_limit integer default 5,
  p_user_id uuid default null,
  p_provider text default null
)
returns table (
  job_id uuid,
  user_id uuid,
  resource_id uuid,
  provider text,
  model text,
  embedding_version smallint,
  dimensions smallint,
  content_hash text,
  content_text text,
  attempt smallint,
  max_attempts smallint,
  lock_token uuid
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_limit integer := least(greatest(coalesce(p_limit, 5), 1), 10);
  v_worker_id text := left(coalesce(nullif(btrim(p_worker_id), ''), 'worker'), 120);
  v_provider text := case
    when p_provider in ('google_gemini', 'nvidia_nemotron') then p_provider
    else null
  end;
  v_stale record;
begin
  if p_user_id is not null and v_provider is null then
    return;
  end if;

  for v_stale in
    select j.id, j.user_id, j.resource_id, j.provider, j.model, j.embedding_version,
           j.content_hash, j.attempts, j.max_attempts
      from public.embedding_jobs j
     where j.job_type = 'embedding'
       and j.status = 'processing'
       and j.lock_expires_at is not null
       and j.lock_expires_at < now()
       and (p_user_id is null or j.user_id = p_user_id)
       and (v_provider is null or j.provider = v_provider)
     order by j.lock_expires_at asc
     limit 100
     for update skip locked
  loop
    if v_stale.attempts >= v_stale.max_attempts then
      update public.embedding_jobs j
         set status = 'failed',
             locked_at = null,
             locked_by = null,
             lock_token = null,
             lock_expires_at = null,
             last_error_code = 'stale_lock',
             last_error_at = now(),
             updated_at = now()
       where j.id = v_stale.id;

      update public.resource_embeddings e
         set status = 'failed',
             embedding = null,
             failure_code = 'stale_lock',
             updated_at = now()
       where e.resource_id = v_stale.resource_id
         and e.user_id = v_stale.user_id
         and e.provider = v_stale.provider
         and e.model = v_stale.model
         and e.embedding_version = v_stale.embedding_version
         and e.content_hash = v_stale.content_hash
         and e.status <> 'ready';
    else
      update public.embedding_jobs j
         set status = 'queued',
             available_at = now(),
             locked_at = null,
             locked_by = null,
             lock_token = null,
             lock_expires_at = null,
             last_error_code = 'stale_lock',
             last_error_at = now(),
             updated_at = now()
       where j.id = v_stale.id;
    end if;
  end loop;

  return query
  with claimable as (
    select j.id
      from public.embedding_jobs j
     where j.job_type = 'embedding'
       and j.status = 'queued'
       and j.available_at <= now()
       and j.attempts < j.max_attempts
       and (p_user_id is null or j.user_id = p_user_id)
       and (v_provider is null or j.provider = v_provider)
     order by j.available_at asc, j.created_at asc
     limit v_limit
     for update skip locked
  ),
  claimed as (
    update public.embedding_jobs j
       set status = 'processing',
           attempts = j.attempts + 1,
           locked_at = now(),
           locked_by = v_worker_id,
           lock_token = gen_random_uuid(),
           lock_expires_at = now() + interval '5 minutes',
           updated_at = now()
     where j.id in (select c.id from claimable c)
    returning j.id, j.user_id, j.resource_id, j.provider, j.model,
              j.embedding_version, j.dimensions, j.content_hash, j.attempts,
              j.max_attempts, j.lock_token
  )
  select c.id,
         c.user_id,
         c.resource_id,
         c.provider,
         c.model,
         c.embedding_version,
         c.dimensions,
         c.content_hash,
         private.resource_embedding_content(c.resource_id),
         c.attempts,
         c.max_attempts,
         c.lock_token
  from claimed c;
end;
$$;

-- ===========================================================================
-- 8b. Keep older embedding RPCs scoped to embedding jobs only
-- ===========================================================================
-- Phase 9 adds a second job kind to the shared durable table. Every existing
-- embedding helper/RPC must ignore enrichment rows so counts, deletes and
-- retries can never touch enrichment state.

create or replace function private.queue_embedding_for_resource(
  p_resource_id uuid,
  p_provider text default 'google_gemini',
  p_model text default 'gemini-embedding-001',
  p_embedding_version smallint default 1,
  p_dimensions smallint default 768
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid;
  v_content text;
  v_hash text;
  v_existing public.resource_embeddings%rowtype;
begin
  if not private.is_supported_embedding_space(
    p_provider,
    p_model,
    p_embedding_version,
    p_dimensions
  ) then
    return;
  end if;

  perform 1 from public.resources r where r.id = p_resource_id for update;
  select r.user_id into v_user_id from public.resources r where r.id = p_resource_id;
  if v_user_id is null then
    return;
  end if;

  v_content := private.resource_embedding_content(p_resource_id);
  v_hash := private.resource_embedding_hash(v_content);

  select *
    into v_existing
    from public.resource_embeddings e
    where e.resource_id = p_resource_id
      and e.provider = p_provider
      and e.model = p_model
      and e.embedding_version = p_embedding_version
    for update;

  if found and v_existing.status = 'ready' and v_existing.content_hash = v_hash then
    delete from public.embedding_jobs j
    where j.resource_id = p_resource_id
      and j.provider = p_provider
      and j.model = p_model
      and j.embedding_version = p_embedding_version
      and j.job_type = 'embedding'
      and j.status in ('queued', 'failed', 'completed');
    return;
  end if;

  insert into public.resource_embeddings as e (
    user_id,
    resource_id,
    provider,
    model,
    embedding_version,
    dimensions,
    status,
    embedding,
    content_hash,
    failure_code,
    embedded_at
  )
  values (
    v_user_id,
    p_resource_id,
    p_provider,
    p_model,
    p_embedding_version,
    p_dimensions,
    'pending',
    null,
    v_hash,
    null,
    null
  )
  on conflict (resource_id, provider, model, embedding_version) do update
    set user_id = excluded.user_id,
        dimensions = excluded.dimensions,
        status = 'pending',
        embedding = null,
        content_hash = excluded.content_hash,
        failure_code = null,
        embedded_at = null,
        updated_at = now()
    where e.status <> 'ready' or e.content_hash <> excluded.content_hash;

  insert into public.embedding_jobs as j (
    user_id,
    resource_id,
    provider,
    model,
    embedding_version,
    dimensions,
    content_hash,
    status,
    attempts,
    max_attempts,
    available_at,
    job_type
  )
  values (
    v_user_id,
    p_resource_id,
    p_provider,
    p_model,
    p_embedding_version,
    p_dimensions,
    v_hash,
    'queued',
    0,
    3,
    now(),
    'embedding'
  )
  on conflict (resource_id, provider, model, embedding_version) do update
    set user_id = excluded.user_id,
        dimensions = excluded.dimensions,
        content_hash = excluded.content_hash,
        status = 'queued',
        attempts = 0,
        available_at = now(),
        locked_at = null,
        locked_by = null,
        lock_token = null,
        lock_expires_at = null,
        last_error_code = null,
        last_error_at = null,
        completed_at = null,
        updated_at = now()
    where j.job_type = 'embedding'
      and (
        j.content_hash <> excluded.content_hash
        or j.status in ('failed', 'completed')
        or (j.status = 'processing' and j.content_hash <> excluded.content_hash)
      );
end;
$$;

create or replace function public.complete_embedding_job(
  p_job_id uuid,
  p_lock_token uuid,
  p_embedding text
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_job public.embedding_jobs%rowtype;
  v_vector extensions.vector(768);
  v_current_hash text;
begin
  select *
    into v_job
    from public.embedding_jobs j
    where j.id = p_job_id
    for update;

  if not found
     or v_job.job_type <> 'embedding'
     or v_job.status <> 'processing'
     or v_job.lock_token is distinct from p_lock_token then
    return 'ignored';
  end if;

  begin
    v_vector := p_embedding::extensions.vector(768);
  exception
    when others then
      return public.fail_embedding_job(p_job_id, p_lock_token, 'malformed_response');
  end;

  if v_vector is null then
    return public.fail_embedding_job(p_job_id, p_lock_token, 'malformed_response');
  end if;

  v_current_hash := private.resource_embedding_hash(
    private.resource_embedding_content(v_job.resource_id)
  );

  if v_current_hash is distinct from v_job.content_hash then
    update public.embedding_jobs j
       set status = 'queued',
           content_hash = v_current_hash,
           attempts = 0,
           available_at = now(),
           locked_at = null,
           locked_by = null,
           lock_token = null,
           lock_expires_at = null,
           updated_at = now()
     where j.id = p_job_id;
    return 'requeued';
  end if;

  insert into public.resource_embeddings as e (
    user_id,
    resource_id,
    provider,
    model,
    embedding_version,
    dimensions,
    status,
    embedding,
    content_hash,
    failure_code,
    embedded_at
  )
  values (
    v_job.user_id,
    v_job.resource_id,
    v_job.provider,
    v_job.model,
    v_job.embedding_version,
    v_job.dimensions,
    'ready',
    v_vector,
    v_job.content_hash,
    null,
    now()
  )
  on conflict (resource_id, provider, model, embedding_version) do update
    set user_id = excluded.user_id,
        dimensions = excluded.dimensions,
        status = 'ready',
        embedding = excluded.embedding,
        content_hash = excluded.content_hash,
        failure_code = null,
        embedded_at = now(),
        updated_at = now();

  update public.embedding_jobs j
     set status = 'completed',
         completed_at = now(),
         locked_at = null,
         locked_by = null,
         lock_token = null,
         lock_expires_at = null,
         last_error_code = null,
         last_error_at = null,
         updated_at = now()
   where j.id = p_job_id;

  return 'completed';
end;
$$;

create or replace function public.fail_embedding_job(
  p_job_id uuid,
  p_lock_token uuid,
  p_error_code text
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_job public.embedding_jobs%rowtype;
  v_code text := left(coalesce(nullif(btrim(p_error_code), ''), 'unknown_error'), 64);
  v_non_retryable constant text[] := array[
    'invalid_api_key',
    'insufficient_permissions',
    'model_unavailable',
    'unsupported_model',
    'invalid_request',
    'credential_missing',
    'missing_encryption_key',
    'invalid_encryption_key',
    'credential_decryption_failed'
  ];
  v_should_retry boolean;
begin
  if v_code !~ '^[a-z0-9_]+$' then
    v_code := 'unknown_error';
  end if;

  select *
    into v_job
    from public.embedding_jobs j
    where j.id = p_job_id
    for update;

  if not found
     or v_job.job_type <> 'embedding'
     or v_job.status <> 'processing'
     or v_job.lock_token is distinct from p_lock_token then
    return 'ignored';
  end if;

  v_should_retry := v_job.attempts < v_job.max_attempts
    and not (v_code = any(v_non_retryable));

  if v_should_retry then
    update public.embedding_jobs j
       set status = 'queued',
           available_at = now() + make_interval(secs => least(300, 30 * greatest(j.attempts, 1))),
           locked_at = null,
           locked_by = null,
           lock_token = null,
           lock_expires_at = null,
           last_error_code = v_code,
           last_error_at = now(),
           updated_at = now()
     where j.id = p_job_id;
    return 'retrying';
  end if;

  update public.embedding_jobs j
     set status = 'failed',
         locked_at = null,
         locked_by = null,
         lock_token = null,
         lock_expires_at = null,
         last_error_code = v_code,
         last_error_at = now(),
         updated_at = now()
   where j.id = p_job_id;

  update public.resource_embeddings e
     set status = 'failed',
         embedding = null,
         failure_code = v_code,
         updated_at = now()
   where e.resource_id = v_job.resource_id
     and e.user_id = v_job.user_id
     and e.provider = v_job.provider
     and e.model = v_job.model
     and e.embedding_version = v_job.embedding_version
     and e.content_hash = v_job.content_hash
     and e.status <> 'ready';

  return 'failed';
end;
$$;

create or replace function public.get_my_embedding_status(
  p_provider text,
  p_model text,
  p_embedding_version smallint
)
returns table (
  total_count bigint,
  ready_count bigint,
  pending_count bigint,
  failed_count bigint,
  queued_jobs bigint,
  running_jobs bigint,
  failed_jobs bigint,
  last_failure_code text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
begin
  if v_user_id is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;

  return query
  select
    (
      select count(*) from public.resource_embeddings e
      where e.user_id = v_user_id
        and e.provider = p_provider
        and e.model = p_model
        and e.embedding_version = p_embedding_version
    ) as total_count,
    (
      select count(*) from public.resource_embeddings e
      where e.user_id = v_user_id
        and e.provider = p_provider
        and e.model = p_model
        and e.embedding_version = p_embedding_version
        and e.status = 'ready'
    ) as ready_count,
    (
      select count(*) from public.resource_embeddings e
      where e.user_id = v_user_id
        and e.provider = p_provider
        and e.model = p_model
        and e.embedding_version = p_embedding_version
        and e.status = 'pending'
    ) as pending_count,
    (
      select count(*) from public.resource_embeddings e
      where e.user_id = v_user_id
        and e.provider = p_provider
        and e.model = p_model
        and e.embedding_version = p_embedding_version
        and e.status = 'failed'
    ) as failed_count,
    (
      select count(*) from public.embedding_jobs j
      where j.user_id = v_user_id
        and j.job_type = 'embedding'
        and j.provider = p_provider
        and j.model = p_model
        and j.embedding_version = p_embedding_version
        and j.status = 'queued'
    ) as queued_jobs,
    (
      select count(*) from public.embedding_jobs j
      where j.user_id = v_user_id
        and j.job_type = 'embedding'
        and j.provider = p_provider
        and j.model = p_model
        and j.embedding_version = p_embedding_version
        and j.status = 'processing'
    ) as running_jobs,
    (
      select count(*) from public.embedding_jobs j
      where j.user_id = v_user_id
        and j.job_type = 'embedding'
        and j.provider = p_provider
        and j.model = p_model
        and j.embedding_version = p_embedding_version
        and j.status = 'failed'
    ) as failed_jobs,
    (
      select j.last_error_code
      from public.embedding_jobs j
      where j.user_id = v_user_id
        and j.job_type = 'embedding'
        and j.provider = p_provider
        and j.model = p_model
        and j.embedding_version = p_embedding_version
        and j.status = 'failed'
      order by j.last_error_at desc nulls last, j.updated_at desc
      limit 1
    ) as last_failure_code;
end;
$$;

create or replace function public.retry_failed_embedding_jobs_for_me(
  p_provider text,
  p_model text,
  p_embedding_version smallint
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_count integer := 0;
begin
  if v_user_id is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;

  update public.embedding_jobs j
     set status = 'queued',
         attempts = 0,
         available_at = now(),
         locked_at = null,
         locked_by = null,
         lock_token = null,
         lock_expires_at = null,
         last_error_code = null,
         last_error_at = null,
         completed_at = null,
         updated_at = now()
   where j.user_id = v_user_id
     and j.job_type = 'embedding'
     and j.provider = p_provider
     and j.model = p_model
     and j.embedding_version = p_embedding_version
     and j.status = 'failed';
  get diagnostics v_count = row_count;

  update public.resource_embeddings e
     set status = 'pending',
         embedding = null,
         failure_code = null,
         embedded_at = null,
         updated_at = now()
   where e.user_id = v_user_id
     and e.provider = p_provider
     and e.model = p_model
     and e.embedding_version = p_embedding_version
     and e.status = 'failed';

  return v_count;
end;
$$;

-- ===========================================================================
-- 9. Backfill existing resources once (idempotent)
-- ===========================================================================

do $$
declare
  v_resource record;
  v_provider text;
  v_model text;
begin
  for v_resource in
    select r.id, r.user_id
      from public.resources r
     where r.enrichment_status = 'not_requested'
     order by r.id
  loop
    v_provider := private.active_embedding_provider(v_resource.user_id);
    v_model := private.active_answer_model(v_provider);

    if v_provider is null or v_model is null then
      update public.resources r
         set enrichment_status = 'waiting_for_ai',
             enrichment_error_code = 'provider_missing',
             enrichment_updated_at = now()
       where r.id = v_resource.id;
    elsif not private.user_has_ai_credential(v_resource.user_id, v_provider) then
      update public.resources r
         set enrichment_status = 'waiting_for_ai',
             enrichment_error_code = 'credential_missing',
             enrichment_updated_at = now()
       where r.id = v_resource.id;
    else
      update public.resources r
         set enrichment_status = 'queued',
             enrichment_error_code = null,
             enrichment_updated_at = now()
       where r.id = v_resource.id;
      perform private.queue_enrichment_for_resource(
        v_resource.id,
        v_provider,
        v_model,
        false
      );
    end if;
  end loop;
end;
$$;

-- ===========================================================================
-- 10. Function privileges
-- ===========================================================================

revoke all on function private.is_supported_answer_model(text, text)
  from public, anon, authenticated, service_role;
revoke all on function private.active_answer_model(text)
  from public, anon, authenticated, service_role;
revoke all on function private.user_has_ai_credential(uuid, text)
  from public, anon, authenticated, service_role;
revoke all on function private.enrichment_job_provider_active(uuid, text, text)
  from public, anon, authenticated, service_role;
revoke all on function private.resource_enrichment_content(uuid)
  from public, anon, authenticated, service_role;
revoke all on function private.queue_enrichment_for_resource(uuid, text, text, boolean)
  from public, anon, authenticated, service_role;
revoke all on function private.queue_embedding_for_resource(uuid, text, text, smallint, smallint)
  from public, anon, authenticated, service_role;
revoke all on function private.resources_queue_enrichment_after_insert()
  from public, anon, authenticated, service_role;
revoke all on function private.apply_enrichment_tags(uuid, uuid, jsonb)
  from public, anon, authenticated, service_role;
revoke all on function private.apply_enrichment_collection(uuid, uuid, uuid, text)
  from public, anon, authenticated, service_role;

revoke all on function public.claim_enrichment_jobs(text, integer, uuid, text)
  from public, anon, authenticated, service_role;
revoke all on function public.record_enrichment_extraction(uuid, uuid, text, text, text, text, text, text)
  from public, anon, authenticated, service_role;
revoke all on function public.complete_enrichment_job(uuid, uuid, jsonb)
  from public, anon, authenticated, service_role;
revoke all on function public.fail_enrichment_job(uuid, uuid, text)
  from public, anon, authenticated, service_role;
revoke all on function public.mark_enrichment_waiting_for_user(uuid, text, text)
  from public, anon, authenticated, service_role;

grant execute on function public.claim_enrichment_jobs(text, integer, uuid, text)
  to service_role;
grant execute on function public.record_enrichment_extraction(uuid, uuid, text, text, text, text, text, text)
  to service_role;
grant execute on function public.complete_enrichment_job(uuid, uuid, jsonb)
  to service_role;
grant execute on function public.fail_enrichment_job(uuid, uuid, text)
  to service_role;
grant execute on function public.mark_enrichment_waiting_for_user(uuid, text, text)
  to service_role;

revoke all on function public.enqueue_my_resource_enrichment(uuid)
  from public, anon, authenticated, service_role;
revoke all on function public.enqueue_my_enrichment_jobs()
  from public, anon, authenticated, service_role;

grant execute on function public.enqueue_my_resource_enrichment(uuid)
  to authenticated;
grant execute on function public.enqueue_my_enrichment_jobs()
  to authenticated;

revoke all on function public.claim_embedding_jobs(text, integer, uuid, text)
  from public, anon, authenticated, service_role;
grant execute on function public.claim_embedding_jobs(text, integer, uuid, text)
  to service_role;
