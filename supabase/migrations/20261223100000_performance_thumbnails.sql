-- MindVault — Performance indexes & lightweight automatic thumbnail pipeline
-- ---------------------------------------------------------------------------
-- 1. Composite indexes matching the real paginated listResources() queries so
--    sorting, type/status filtering and deterministic (field, id) tie-breaking
--    stay fast as libraries grow to thousands of resources.
-- 2. Thumbnail metadata columns on public.resources (nullable / safe defaults;
--    existing rows remain untouched).
-- 3. Service-role-only public.thumbnail_jobs queue with bounded retries,
--    exponential backoff, stale-lock recovery and duplicate prevention — kept
--    separate from embedding_jobs so thumbnail work never competes with AI
--    embedding or enrichment jobs and requires no AI provider credentials.
-- 4. Controlled Supabase Storage bucket (`resource-thumbnails`) for cached
--    320x180 content-addressed WebP previews (<= 60 KB, service-role write).
--
-- Safe to re-run: uses IF NOT EXISTS, DROP ... IF EXISTS and CREATE OR REPLACE.
-- ---------------------------------------------------------------------------

-- 1. Query-aligned composite indexes for pagination, sorting & filtering -----

create index if not exists resources_user_saved_at_id_idx
  on public.resources (user_id, saved_at desc, id desc);

create index if not exists resources_user_updated_at_id_idx
  on public.resources (user_id, updated_at desc, id desc);

create index if not exists resources_user_status_saved_at_idx
  on public.resources (user_id, status, saved_at desc, id desc);

create index if not exists resources_user_type_saved_at_idx
  on public.resources (user_id, resource_type, saved_at desc, id desc);

create index if not exists resources_user_title_id_idx
  on public.resources (user_id, title asc, id asc);

-- 2. Thumbnail status & provenance columns on public.resources ---------------

alter table public.resources
  add column if not exists thumbnail_status text not null default 'not_requested',
  add column if not exists thumbnail_source text,
  add column if not exists thumbnail_error_code text,
  add column if not exists thumbnail_hash text,
  add column if not exists thumbnail_updated_at timestamptz;

alter table public.resources
  drop constraint if exists resources_thumbnail_status_check;
alter table public.resources
  add constraint resources_thumbnail_status_check
  check (
    thumbnail_status in ('not_requested', 'pending', 'processing', 'ready', 'skipped', 'failed')
  );

alter table public.resources
  drop constraint if exists resources_thumbnail_source_check;
alter table public.resources
  add constraint resources_thumbnail_source_check
  check (
    thumbnail_source is null
    or thumbnail_source in ('youtube', 'og_image', 'twitter_image', 'image_src', 'oembed')
  );

alter table public.resources
  drop constraint if exists resources_thumbnail_error_code_check;
alter table public.resources
  add constraint resources_thumbnail_error_code_check
  check (
    thumbnail_error_code is null
    or (char_length(thumbnail_error_code) <= 64 and thumbnail_error_code ~ '^[a-z0-9_]+$')
  );

alter table public.resources
  drop constraint if exists resources_thumbnail_hash_check;
alter table public.resources
  add constraint resources_thumbnail_hash_check
  check (thumbnail_hash is null or thumbnail_hash ~ '^[a-f0-9]{64}$');

comment on column public.resources.thumbnail_status is
  'Background thumbnail fetch status. Never blocks resource saving or listing.';
comment on column public.resources.thumbnail_source is
  'Provenance of the cached thumbnail image (youtube, og_image, twitter_image, image_src, oembed).';
comment on column public.resources.thumbnail_hash is
  'SHA-256 hex hash of the cached WebP preview used for content-addressed deduplication.';

-- 3. Controlled Supabase Storage bucket (guarded if storage schema absent) ---

do $$
begin
  if exists (
    select 1
    from information_schema.tables
    where table_schema = 'storage' and table_name = 'buckets'
  ) then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values (
      'resource-thumbnails',
      'resource-thumbnails',
      true,
      61440,
      array['image/webp']
    )
    on conflict (id) do update
      set file_size_limit = excluded.file_size_limit,
          allowed_mime_types = excluded.allowed_mime_types;
  end if;
end $$;

-- 4. Durable, service-role-only thumbnail job queue --------------------------

create table if not exists public.thumbnail_jobs (
  id uuid primary key default gen_random_uuid(),
  resource_id uuid not null unique,
  user_id uuid not null references auth.users (id) on delete cascade,
  status text not null default 'pending' check (
    status in ('pending', 'processing', 'completed', 'failed')
  ),
  attempts integer not null default 0 check (attempts >= 0),
  max_attempts integer not null default 3 check (max_attempts between 1 and 5),
  available_at timestamptz not null default now(),
  locked_at timestamptz,
  locked_by text check (locked_by is null or char_length(locked_by) <= 100),
  lock_token uuid,
  last_error_code text check (
    last_error_code is null
    or (char_length(last_error_code) <= 64 and last_error_code ~ '^[a-z0-9_]+$')
  ),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint thumbnail_jobs_resource_fkey
    foreign key (resource_id, user_id)
    references public.resources (id, user_id)
    on delete cascade
);

comment on table public.thumbnail_jobs is
  'Low-priority durable queue for fetching and resizing resource thumbnails. Service-role only.';

create index if not exists thumbnail_jobs_claim_idx
  on public.thumbnail_jobs (status, available_at)
  where status in ('pending', 'processing');

create index if not exists thumbnail_jobs_user_idx
  on public.thumbnail_jobs (user_id, status);

drop trigger if exists thumbnail_jobs_set_updated_at on public.thumbnail_jobs;
create trigger thumbnail_jobs_set_updated_at
  before update on public.thumbnail_jobs
  for each row execute function private.set_updated_at();

alter table public.thumbnail_jobs enable row level security;

revoke all on table public.thumbnail_jobs from public, anon, authenticated, service_role;
grant all on table public.thumbnail_jobs to service_role;

-- Enqueue a thumbnail job automatically when a new resource is inserted without
-- an already-cached thumbnail. Never fails the parent insert.
create or replace function private.enqueue_thumbnail_on_resource_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.thumbnail_url is null then
    insert into public.thumbnail_jobs (resource_id, user_id, status, available_at)
    values (new.id, new.user_id, 'pending', now())
    on conflict (resource_id) do nothing;

    update public.resources
       set thumbnail_status = 'pending',
           thumbnail_error_code = null
     where id = new.id
       and thumbnail_status = 'not_requested';
  end if;
  return new;
end;
$$;

drop trigger if exists resources_enqueue_thumbnail_insert on public.resources;
create trigger resources_enqueue_thumbnail_insert
  after insert on public.resources
  for each row execute function private.enqueue_thumbnail_on_resource_insert();

-- 5. Service-role worker RPCs ------------------------------------------------

create or replace function public.claim_thumbnail_jobs(
  p_worker_id text,
  p_limit integer default 3,
  p_user_id uuid default null
)
returns table (
  job_id uuid,
  user_id uuid,
  resource_id uuid,
  original_url text,
  platform text,
  resource_type text,
  extracted_title text,
  attempt integer,
  max_attempts integer,
  lock_token uuid
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_limit integer := least(greatest(coalesce(p_limit, 3), 1), 10);
  v_worker text := left(coalesce(nullif(btrim(p_worker_id), ''), 'thumbnail-worker'), 100);
  v_stale_before timestamptz := now() - interval '5 minutes';
begin
  -- Recover stale locks first so a crashed worker never strands a job.
  update public.thumbnail_jobs j
     set status = case when j.attempts >= j.max_attempts then 'failed' else 'pending' end,
         locked_at = null,
         locked_by = null,
         lock_token = null,
         last_error_code = case when j.attempts >= j.max_attempts then 'stale_lock' else j.last_error_code end,
         available_at = case when j.attempts >= j.max_attempts then j.available_at else now() + interval '1 minute' end
   where j.status = 'processing'
     and j.locked_at < v_stale_before
     and (p_user_id is null or j.user_id = p_user_id);

  return query
  with candidate as (
    select j.id
      from public.thumbnail_jobs j
      join public.resources r
        on r.id = j.resource_id
       and r.user_id = j.user_id
     where j.status = 'pending'
       and j.available_at <= now()
       and j.attempts < j.max_attempts
       and (p_user_id is null or j.user_id = p_user_id)
       and r.thumbnail_url is null
     order by j.available_at asc, j.created_at asc
     limit v_limit
     for update of j skip locked
  ),
  locked as (
    update public.thumbnail_jobs j
       set status = 'processing',
           attempts = j.attempts + 1,
           locked_at = now(),
           locked_by = v_worker,
           lock_token = gen_random_uuid()
      from candidate c
     where j.id = c.id
    returning j.id, j.user_id, j.resource_id, j.attempts, j.max_attempts, j.lock_token
  ),
  mark_resource as (
    update public.resources r
       set thumbnail_status = 'processing',
           thumbnail_updated_at = now()
      from locked l
     where r.id = l.resource_id
       and r.user_id = l.user_id
       and r.thumbnail_url is null
  )
  select
    l.id as job_id,
    l.user_id,
    l.resource_id,
    r.original_url,
    coalesce(r.platform, 'website') as platform,
    r.resource_type,
    coalesce(r.extracted_title, '') as extracted_title,
    l.attempts as attempt,
    l.max_attempts,
    l.lock_token
  from locked l
  join public.resources r
    on r.id = l.resource_id
   and r.user_id = l.user_id;
end;
$$;

create or replace function public.complete_thumbnail_job(
  p_job_id uuid,
  p_lock_token uuid,
  p_thumbnail_url text default null,
  p_source text default null,
  p_hash text default null,
  p_status text default 'ready',
  p_error_code text default null
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_job public.thumbnail_jobs%rowtype;
  v_safe_status text;
  v_safe_error text;
begin
  select *
    into v_job
    from public.thumbnail_jobs
   where id = p_job_id
     and status = 'processing'
     and lock_token = p_lock_token
   for update;

  if not found then
    return 'ignored';
  end if;

  if p_status = 'ready' and p_thumbnail_url is not null then
    v_safe_status := 'ready';
    v_safe_error := null;
    update public.resources
       set thumbnail_url = left(p_thumbnail_url, 2048),
           thumbnail_status = 'ready',
           thumbnail_source = case
             when p_source in ('youtube', 'og_image', 'twitter_image', 'image_src', 'oembed') then p_source
             else null
           end,
           thumbnail_hash = case
             when p_hash ~ '^[a-f0-9]{64}$' then p_hash
             else null
           end,
           thumbnail_error_code = null,
           thumbnail_updated_at = now()
     where id = v_job.resource_id
       and user_id = v_job.user_id
       and thumbnail_url is null;
  else
    v_safe_status := 'skipped';
    v_safe_error := case
      when p_error_code is not null and char_length(p_error_code) <= 64 and p_error_code ~ '^[a-z0-9_]+$'
        then p_error_code
      else 'no_image'
    end;
    update public.resources
       set thumbnail_status = v_safe_status,
           thumbnail_error_code = v_safe_error,
           thumbnail_updated_at = now()
     where id = v_job.resource_id
       and user_id = v_job.user_id
       and thumbnail_url is null;
  end if;

  update public.thumbnail_jobs
     set status = 'completed',
         locked_at = null,
         locked_by = null,
         lock_token = null,
         last_error_code = v_safe_error
   where id = v_job.id;

  return 'completed';
end;
$$;

create or replace function public.fail_thumbnail_job(
  p_job_id uuid,
  p_lock_token uuid,
  p_error_code text,
  p_permanent boolean default false
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_job public.thumbnail_jobs%rowtype;
  v_code text := case
    when p_error_code is not null and char_length(p_error_code) <= 64 and p_error_code ~ '^[a-z0-9_]+$'
      then p_error_code
    else 'unknown_error'
  end;
  v_retry boolean;
  v_delay interval;
begin
  select *
    into v_job
    from public.thumbnail_jobs
   where id = p_job_id
     and status = 'processing'
     and lock_token = p_lock_token
   for update;

  if not found then
    return 'ignored';
  end if;

  v_retry := (not coalesce(p_permanent, false)) and v_job.attempts < v_job.max_attempts;

  if v_retry then
    v_delay := case v_job.attempts
      when 1 then interval '2 minutes'
      when 2 then interval '10 minutes'
      else interval '30 minutes'
    end;

    update public.thumbnail_jobs
       set status = 'pending',
           available_at = now() + v_delay,
           locked_at = null,
           locked_by = null,
           lock_token = null,
           last_error_code = v_code
     where id = v_job.id;

    update public.resources
       set thumbnail_status = 'pending',
           thumbnail_error_code = v_code,
           thumbnail_updated_at = now()
     where id = v_job.resource_id
       and user_id = v_job.user_id
       and thumbnail_url is null;

    return 'retrying';
  end if;

  update public.thumbnail_jobs
     set status = 'failed',
         locked_at = null,
         locked_by = null,
         lock_token = null,
         last_error_code = v_code
   where id = v_job.id;

  update public.resources
     set thumbnail_status = 'failed',
         thumbnail_error_code = v_code,
         thumbnail_updated_at = now()
   where id = v_job.resource_id
     and user_id = v_job.user_id
     and thumbnail_url is null;

  return 'failed';
end;
$$;

revoke all on function private.enqueue_thumbnail_on_resource_insert() from public, anon, authenticated, service_role;
revoke all on function public.claim_thumbnail_jobs(text, integer, uuid) from public, anon, authenticated;
revoke all on function public.complete_thumbnail_job(uuid, uuid, text, text, text, text, text) from public, anon, authenticated;
revoke all on function public.fail_thumbnail_job(uuid, uuid, text, boolean) from public, anon, authenticated;

grant execute on function public.claim_thumbnail_jobs(text, integer, uuid) to service_role;
grant execute on function public.complete_thumbnail_job(uuid, uuid, text, text, text, text, text) to service_role;
grant execute on function public.fail_thumbnail_job(uuid, uuid, text, boolean) to service_role;
