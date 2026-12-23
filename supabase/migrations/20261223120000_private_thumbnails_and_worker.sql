-- MindVault — Private Thumbnail Storage, Reference-Aware Cleanup & Backfill
-- ---------------------------------------------------------------------------
-- Forward-only migration applied after 20261223100000_performance_thumbnails.sql.
-- Does not drop tables, delete resources or destroy existing metadata.
--
-- 1. Converts `resource-thumbnails` Supabase Storage bucket to PRIVATE
--    (public = false) with owner-prefix read policy and service-role writes.
-- 2. Adds index on (user_id, thumbnail_hash) for fast reference counting.
-- 3. Adds service-role-only `public.thumbnail_cleanup_queue` (NO cascade FK
--    to auth.users so account-deletion orphans are still cleaned up safely).
-- 4. Adds delete/update triggers on public.resources to enqueue cleanup after
--    a short grace window; cleanup RPCs re-verify zero remaining references
--    for that user before returning any object path for deletion.
-- 5. Hardens `complete_thumbnail_job` so ready URLs must point at the
--    authenticated `/api/thumbnails/...` delivery route.
-- 6. Adds bounded `enqueue_missing_thumbnails(p_limit)` backfill RPC for
--    pre-migration resources (`thumbnail_status = 'not_requested'`).
-- ---------------------------------------------------------------------------

-- 1. Convert bucket to private and add safe storage.objects RLS --------------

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
      false,
      61440,
      array['image/webp']
    )
    on conflict (id) do update
      set public = false,
          file_size_limit = excluded.file_size_limit,
          allowed_mime_types = excluded.allowed_mime_types;
  end if;

  if exists (
    select 1
    from information_schema.tables
    where table_schema = 'storage' and table_name = 'objects'
  ) then
    execute 'drop policy if exists resource_thumbnails_select_own on storage.objects';
    execute $pol$
      create policy resource_thumbnails_select_own
        on storage.objects
        for select
        to authenticated
        using (
          bucket_id = 'resource-thumbnails'
          and (storage.foldername(name))[1] = (select auth.uid())::text
        )
    $pol$;
  end if;
end $$;

-- 2. Index for reference-counted cleanup lookups -----------------------------

create index if not exists resources_user_thumbnail_hash_idx
  on public.resources (user_id, thumbnail_hash)
  where thumbnail_hash is not null;

-- 3. Service-role-only reference-aware cleanup queue -------------------------
-- Intentionally NO foreign key on user_id -> auth.users ON DELETE CASCADE so
-- deleting an entire account leaves its queued Storage cleanup entries intact
-- for the scheduled worker to remove.

create table if not exists public.thumbnail_cleanup_queue (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  hash text not null check (hash ~ '^[a-f0-9]{64}$'),
  object_path text not null check (
    object_path = user_id::text || '/thumbnails/' || hash || '.webp'
  ),
  status text not null default 'pending' check (
    status in ('pending', 'processing', 'completed', 'failed')
  ),
  attempts integer not null default 0 check (attempts >= 0),
  max_attempts integer not null default 3 check (max_attempts between 1 and 5),
  available_at timestamptz not null default (now() + interval '1 minute'),
  locked_at timestamptz,
  lock_token uuid,
  last_error_code text check (
    last_error_code is null
    or (char_length(last_error_code) <= 64 and last_error_code ~ '^[a-z0-9_]+$')
  ),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint thumbnail_cleanup_queue_user_object_key unique (user_id, object_path)
);

create index if not exists thumbnail_cleanup_queue_claim_idx
  on public.thumbnail_cleanup_queue (status, available_at)
  where status in ('pending', 'processing');

drop trigger if exists thumbnail_cleanup_queue_set_updated_at on public.thumbnail_cleanup_queue;
create trigger thumbnail_cleanup_queue_set_updated_at
  before update on public.thumbnail_cleanup_queue
  for each row execute function private.set_updated_at();

alter table public.thumbnail_cleanup_queue enable row level security;

revoke all on table public.thumbnail_cleanup_queue from public, anon, authenticated, service_role;
grant all on table public.thumbnail_cleanup_queue to service_role;

-- 4. Cleanup enqueue triggers ------------------------------------------------

create or replace function private.enqueue_thumbnail_cleanup(
  p_user_id uuid,
  p_hash text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_user_id is null or p_hash is null or p_hash !~ '^[a-f0-9]{64}$' then
    return;
  end if;

  insert into public.thumbnail_cleanup_queue (
    user_id,
    hash,
    object_path,
    status,
    attempts,
    available_at
  )
  values (
    p_user_id,
    p_hash,
    p_user_id::text || '/thumbnails/' || p_hash || '.webp',
    'pending',
    0,
    now() + interval '1 minute'
  )
  on conflict (user_id, object_path) do update
    set status = 'pending',
        attempts = 0,
        available_at = greatest(public.thumbnail_cleanup_queue.available_at, now() + interval '1 minute'),
        locked_at = null,
        lock_token = null,
        last_error_code = null;
end;
$$;

create or replace function private.handle_resource_thumbnail_cleanup()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    perform private.enqueue_thumbnail_cleanup(old.user_id, old.thumbnail_hash);
    return old;
  end if;

  if tg_op = 'UPDATE' and old.thumbnail_hash is distinct from new.thumbnail_hash then
    perform private.enqueue_thumbnail_cleanup(old.user_id, old.thumbnail_hash);
  end if;
  return new;
end;
$$;

drop trigger if exists resources_thumbnail_cleanup_delete on public.resources;
create trigger resources_thumbnail_cleanup_delete
  after delete on public.resources
  for each row
  when (old.thumbnail_hash is not null)
  execute function private.handle_resource_thumbnail_cleanup();

drop trigger if exists resources_thumbnail_cleanup_update on public.resources;
create trigger resources_thumbnail_cleanup_update
  after update of thumbnail_hash on public.resources
  for each row
  when (old.thumbnail_hash is not null and old.thumbnail_hash is distinct from new.thumbnail_hash)
  execute function private.handle_resource_thumbnail_cleanup();

-- 5. Reference-aware cleanup RPCs (service-role only) ------------------------

create or replace function public.claim_thumbnail_cleanup_jobs(
  p_limit integer default 15
)
returns table (
  job_id uuid,
  user_id uuid,
  hash text,
  object_path text,
  lock_token uuid
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_limit integer := least(greatest(coalesce(p_limit, 15), 1), 50);
  v_stale_before timestamptz := now() - interval '5 minutes';
begin
  -- Recover stale cleanup locks.
  update public.thumbnail_cleanup_queue q
     set status = case when q.attempts >= q.max_attempts then 'failed' else 'pending' end,
         locked_at = null,
         lock_token = null,
         last_error_code = case when q.attempts >= q.max_attempts then 'stale_lock' else q.last_error_code end,
         available_at = case when q.attempts >= q.max_attempts then q.available_at else now() + interval '1 minute' end
   where q.status = 'processing'
     and q.locked_at < v_stale_before;

  -- Drop queued cleanups for objects still referenced by any resource of that user.
  delete from public.thumbnail_cleanup_queue q
   where q.status = 'pending'
     and q.available_at <= now()
     and exists (
       select 1
         from public.resources r
        where r.user_id = q.user_id
          and r.thumbnail_hash = q.hash
     );

  return query
  with candidate as (
    select q.id
      from public.thumbnail_cleanup_queue q
     where q.status = 'pending'
       and q.available_at <= now()
       and q.attempts < q.max_attempts
       and not exists (
         select 1
           from public.resources r
          where r.user_id = q.user_id
            and r.thumbnail_hash = q.hash
       )
     order by q.available_at asc, q.created_at asc
     limit v_limit
     for update of q skip locked
  ),
  locked as (
    update public.thumbnail_cleanup_queue q
       set status = 'processing',
           attempts = q.attempts + 1,
           locked_at = now(),
           lock_token = gen_random_uuid()
      from candidate c
     where q.id = c.id
    returning q.id, q.user_id, q.hash, q.object_path, q.lock_token
  )
  select l.id as job_id, l.user_id, l.hash, l.object_path, l.lock_token
    from locked l;
end;
$$;

create or replace function public.complete_thumbnail_cleanup_job(
  p_job_id uuid,
  p_lock_token uuid
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_deleted integer;
begin
  delete from public.thumbnail_cleanup_queue
   where id = p_job_id
     and status = 'processing'
     and lock_token = p_lock_token;
  get diagnostics v_deleted = row_count;
  if v_deleted = 0 then
    return 'ignored';
  end if;
  return 'completed';
end;
$$;

create or replace function public.fail_thumbnail_cleanup_job(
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
  v_job public.thumbnail_cleanup_queue%rowtype;
  v_code text := case
    when p_error_code is not null and char_length(p_error_code) <= 64 and p_error_code ~ '^[a-z0-9_]+$'
      then p_error_code
    else 'storage_error'
  end;
begin
  select *
    into v_job
    from public.thumbnail_cleanup_queue
   where id = p_job_id
     and status = 'processing'
     and lock_token = p_lock_token
   for update;

  if not found then
    return 'ignored';
  end if;

  if v_job.attempts < v_job.max_attempts then
    update public.thumbnail_cleanup_queue
       set status = 'pending',
           available_at = now() + (case v_job.attempts when 1 then interval '5 minutes' else interval '30 minutes' end),
           locked_at = null,
           lock_token = null,
           last_error_code = v_code
     where id = v_job.id;
    return 'retrying';
  end if;

  update public.thumbnail_cleanup_queue
     set status = 'failed',
         locked_at = null,
         lock_token = null,
         last_error_code = v_code
   where id = v_job.id;
  return 'failed';
end;
$$;

-- 6. Harden complete_thumbnail_job to accept only /api/thumbnails/ URLs ------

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

  if p_status = 'ready'
     and p_thumbnail_url is not null
     and p_thumbnail_url like '/api/thumbnails/' || v_job.resource_id::text || '%'
     and p_hash ~ '^[a-f0-9]{64}$'
  then
    v_safe_status := 'ready';
    v_safe_error := null;
    update public.resources
       set thumbnail_url = left(p_thumbnail_url, 2048),
           thumbnail_status = 'ready',
           thumbnail_source = case
             when p_source in ('youtube', 'og_image', 'twitter_image', 'image_src', 'oembed') then p_source
             else null
           end,
           thumbnail_hash = p_hash,
           thumbnail_error_code = null,
           thumbnail_updated_at = now()
     where id = v_job.resource_id
       and user_id = v_job.user_id
       and (thumbnail_url is null or thumbnail_url like '/storage/v1/object/public/%');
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

-- 7. Bounded, idempotent backfill RPC for pre-migration resources ------------

create or replace function public.enqueue_missing_thumbnails(
  p_limit integer default 15
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_limit integer := least(greatest(coalesce(p_limit, 15), 1), 100);
  v_enqueued integer := 0;
begin
  with targets as (
    select r.id, r.user_id
      from public.resources r
     where r.thumbnail_url is null
       and r.thumbnail_status = 'not_requested'
       and not exists (
         select 1
           from public.thumbnail_jobs j
          where j.resource_id = r.id
       )
     order by r.saved_at desc, r.id desc
     limit v_limit
     for update of r skip locked
  ),
  inserted as (
    insert into public.thumbnail_jobs (resource_id, user_id, status, available_at)
    select t.id, t.user_id, 'pending', now()
      from targets t
    on conflict (resource_id) do nothing
    returning resource_id
  ),
  marked as (
    update public.resources r
       set thumbnail_status = 'pending',
           thumbnail_error_code = null
      from inserted i
     where r.id = i.resource_id
    returning r.id
  )
  select count(*) into v_enqueued from marked;

  return v_enqueued;
end;
$$;

-- 8. Least-privilege grants --------------------------------------------------

revoke all on function private.enqueue_thumbnail_cleanup(uuid, text) from public, anon, authenticated, service_role;
revoke all on function private.handle_resource_thumbnail_cleanup() from public, anon, authenticated, service_role;
revoke all on function public.claim_thumbnail_cleanup_jobs(integer) from public, anon, authenticated;
revoke all on function public.complete_thumbnail_cleanup_job(uuid, uuid) from public, anon, authenticated;
revoke all on function public.fail_thumbnail_cleanup_job(uuid, uuid, text) from public, anon, authenticated;
revoke all on function public.enqueue_missing_thumbnails(integer) from public, anon, authenticated;
revoke all on function public.complete_thumbnail_job(uuid, uuid, text, text, text, text, text) from public, anon, authenticated;

grant execute on function public.claim_thumbnail_cleanup_jobs(integer) to service_role;
grant execute on function public.complete_thumbnail_cleanup_job(uuid, uuid) to service_role;
grant execute on function public.fail_thumbnail_cleanup_job(uuid, uuid, text) to service_role;
grant execute on function public.enqueue_missing_thumbnails(integer) to service_role;
grant execute on function public.complete_thumbnail_job(uuid, uuid, text, text, text, text, text) to service_role;
