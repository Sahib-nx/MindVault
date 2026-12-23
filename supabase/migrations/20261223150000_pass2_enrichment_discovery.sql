-- MindVault Pass 2 — Fix enrichment collection/tag discovery & cron claiming
-- ---------------------------------------------------------------------------
-- Forward-only migration applied after 20261223120000_private_thumbnails_and_worker.sql.
-- Does not drop tables, delete rows or alter existing user data.
--
-- 1. Fixes `public.claim_enrichment_jobs()` to return the resource owner's
--    EXISTING library tags (up to 100) and collections (up to 50) in
--    deterministic order, instead of only associations already attached to the
--    current resource (which were always [] on newly saved links).
-- 2. Adds `private.user_has_ai_credential(j.user_id, j.provider)` inside
--    `claim_enrichment_jobs()` so cross-user scheduled runs never claim jobs
--    for users missing a credential.
-- 3. Allows `complete_enrichment_job()` to record `insufficient_metadata` as
--    `enrichment_error_code` when source evidence is too sparse to support a
--    rich summary/tags/collection (without breaking existing status checks).
-- ---------------------------------------------------------------------------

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
       and private.user_has_ai_credential(j.user_id, j.provider)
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
         -- Return the owner's existing library tags (bounded, deterministic)
         -- instead of only tags already linked to this resource.
         coalesce(
           (
             select array_agg(t_sub.name order by lower(btrim(t_sub.name)) asc, t_sub.id asc)
               from (
                 select t.id, t.name
                   from public.tags t
                  where t.user_id = c.user_id
                  order by lower(btrim(t.name)) asc, t.id asc
                  limit 100
               ) t_sub
           ),
           array[]::text[]
         ),
         -- Return the owner's existing collections (bounded, deterministic)
         -- so AI can match existing collections rather than always receiving [].
         coalesce(
           (
             select jsonb_agg(
               jsonb_build_object('id', col_sub.id, 'name', col_sub.name)
               order by lower(btrim(col_sub.name)) asc, col_sub.id asc
             )
               from (
                 select col.id, col.name
                   from public.collections col
                  where col.user_id = c.user_id
                  order by lower(btrim(col_sub.name)) asc, col.id asc
                  limit 50
               ) col_sub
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

-- Allow cross-user embedding claims to skip owners without a stored credential.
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
       and private.active_embedding_provider(j.user_id) = j.provider
       and private.user_has_ai_credential(j.user_id, j.provider)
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
              j.embedding_version, j.dimensions, j.content_hash, j.attempts, j.max_attempts, j.lock_token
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

-- Record safe `insufficient_metadata` code when AI succeeds with sparse context.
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
  v_insufficient boolean := false;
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

  v_insufficient := coalesce((p_result ->> 'insufficient_metadata')::boolean, false);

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
         enrichment_error_code = case when v_insufficient then 'insufficient_metadata' else null end,
         enrichment_updated_at = now()
   where r.id = v_job.resource_id
     and r.user_id = v_job.user_id;

  if not v_resource.tags_locked and not v_insufficient then
    perform private.apply_enrichment_tags(
      v_job.resource_id,
      v_job.user_id,
      p_result -> 'tags'
    );
  end if;

  if not v_resource.collections_locked and not v_insufficient then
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
         last_error_code = case when v_insufficient then 'insufficient_metadata' else null end,
         last_error_at = case when v_insufficient then now() else null end,
         updated_at = now()
   where j.id = p_job_id;

  return 'completed';
end;
$$;

revoke all on function public.claim_enrichment_jobs(text, integer, uuid, text) from public, anon, authenticated, service_role;
revoke all on function public.claim_embedding_jobs(text, integer, uuid, text) from public, anon, authenticated, service_role;
revoke all on function public.complete_enrichment_job(uuid, uuid, jsonb) from public, anon, authenticated, service_role;

grant execute on function public.claim_enrichment_jobs(text, integer, uuid, text) to service_role;
grant execute on function public.claim_embedding_jobs(text, integer, uuid, text) to service_role;
grant execute on function public.complete_enrichment_job(uuid, uuid, jsonb) to service_role;
