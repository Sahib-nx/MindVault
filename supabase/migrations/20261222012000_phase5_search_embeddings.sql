-- MindVault Phase 5 — Keyword, semantic and hybrid search with durable embeddings
-- ---------------------------------------------------------------------------
-- Adds:
-- - extensions.vector (pgvector) and 768-dimensional embedding storage.
-- - public.resource_search_index: trigger-maintained tsvector documents over
--   resource title, description, URL, type, platform, tags and collection
--   names, with a GIN index for PostgreSQL full-text search.
-- - public.resource_embeddings: one current embedding per resource, provider,
--   model and embedding version, with explicit pending/ready/failed status.
-- - public.embedding_jobs: durable, retryable background jobs with unique
--   per-resource/model/version rows, locked claiming, stale-lock recovery and
--   safe failure codes.
-- - Hardened search and worker RPC functions. Embedding and job tables have no
--   direct API grants. Search functions are SECURITY DEFINER, use a fixed
--   empty search_path, derive the caller from auth.uid(), and return only
--   resource ids and scores — never vectors or other users' rows.
--
-- Embedding contract (verified against Gemini Embedding docs and the installed
-- @google/genai SDK):
--   provider: google_gemini
--   model: gemini-embedding-001
--   dimensions: 768 (Matryoshka output dimensionality)
--   document task: RETRIEVAL_DOCUMENT, query task: RETRIEVAL_QUERY
--   similarity: cosine distance via pgvector <=> with HNSW cosine indexing.
--
-- This migration is intentionally NOT applied remotely by the Phase 5 work.
-- ---------------------------------------------------------------------------

create schema if not exists extensions;

create extension if not exists vector with schema extensions;

-- Search index documents -----------------------------------------------------
-- Kept separate from public.resources so refreshing the tsvector when a tag or
-- collection is renamed does not bump resources.updated_at.
create table if not exists public.resource_search_index (
  resource_id uuid primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  search_vector tsvector not null,
  updated_at timestamptz not null default now(),
  constraint resource_search_index_resource_fkey
    foreign key (resource_id, user_id)
    references public.resources (id, user_id)
    on delete cascade
);

comment on table public.resource_search_index is
  'Trigger-maintained PostgreSQL full-text search documents. No direct API access.';

create index if not exists resource_search_index_search_vector_gin_idx
  on public.resource_search_index using gin (search_vector);
create index if not exists resource_search_index_user_id_idx
  on public.resource_search_index (user_id);

-- Embeddings -----------------------------------------------------------------
create table if not exists public.resource_embeddings (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  resource_id uuid not null,
  provider text not null check (provider in ('google_gemini')),
  model text not null check (char_length(btrim(model)) between 1 and 120),
  embedding_version smallint not null default 1 check (embedding_version >= 1),
  dimensions smallint not null default 768 check (dimensions = 768),
  status text not null default 'pending' check (status in ('pending', 'ready', 'failed')),
  embedding extensions.vector(768),
  content_hash text not null check (char_length(content_hash) = 64),
  failure_code text check (failure_code is null or char_length(failure_code) <= 64),
  embedded_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint resource_embeddings_resource_fkey
    foreign key (resource_id, user_id)
    references public.resources (id, user_id)
    on delete cascade,
  constraint resource_embeddings_resource_model_key
    unique (resource_id, provider, model, embedding_version),
  constraint resource_embeddings_ready_vector_check check (
    (status = 'ready' and embedding is not null)
    or (status <> 'ready' and embedding is null)
  )
);

comment on table public.resource_embeddings is
  'One current embedding per resource, provider, model and embedding version. Server-only: no API grants.';
comment on column public.resource_embeddings.embedding is
  '768-dimensional pgvector embedding. Similarity operator: cosine distance <=>.';
comment on column public.resource_embeddings.content_hash is
  'SHA-256 of the exact stored metadata text embedded; prevents unnecessary re-embedding.';

create index if not exists resource_embeddings_owner_model_idx
  on public.resource_embeddings (user_id, provider, model, embedding_version, status);
create index if not exists resource_embeddings_embedding_hnsw_idx
  on public.resource_embeddings using hnsw (embedding extensions.vector_cosine_ops);

drop trigger if exists resource_embeddings_set_updated_at on public.resource_embeddings;
create trigger resource_embeddings_set_updated_at
  before update on public.resource_embeddings
  for each row execute function private.set_updated_at();

-- Durable embedding jobs -----------------------------------------------------
create table if not exists public.embedding_jobs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  resource_id uuid not null,
  provider text not null check (provider in ('google_gemini')),
  model text not null check (char_length(btrim(model)) between 1 and 120),
  embedding_version smallint not null default 1 check (embedding_version >= 1),
  dimensions smallint not null default 768 check (dimensions = 768),
  content_hash text not null check (char_length(content_hash) = 64),
  status text not null default 'queued' check (
    status in ('queued', 'processing', 'completed', 'failed')
  ),
  attempts smallint not null default 0
    constraint embedding_jobs_attempts_nonnegative_check check (attempts >= 0),
  max_attempts smallint not null default 3
    constraint embedding_jobs_max_attempts_range_check check (max_attempts between 1 and 10),
  available_at timestamptz not null default now(),
  locked_at timestamptz,
  locked_by text check (locked_by is null or char_length(locked_by) <= 120),
  lock_token uuid,
  lock_expires_at timestamptz,
  last_error_code text check (last_error_code is null or char_length(last_error_code) <= 64),
  last_error_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint embedding_jobs_resource_fkey
    foreign key (resource_id, user_id)
    references public.resources (id, user_id)
    on delete cascade,
  constraint embedding_jobs_resource_model_key
    unique (resource_id, provider, model, embedding_version),
  constraint embedding_jobs_attempts_check check (attempts <= max_attempts),
  constraint embedding_jobs_lock_check check (
    (status = 'processing' and lock_token is not null and lock_expires_at is not null)
    or (status <> 'processing' and lock_token is null and lock_expires_at is null)
  )
);

-- Add or verify the cross-column attempts limit without duplicating a
-- correctly defined existing constraint or silently accepting a wrong one.
-- (PostgreSQL auto-names an inline attempts CHECK as
-- embedding_jobs_attempts_check, so the inline checks above have explicit
-- names to avoid colliding with this table-level constraint.)
--
-- Compare the actual expression after stripping only formatting, quoting,
-- casts, qualification and NOT VALID/NO INHERIT. Underscores are part of
-- identifiers and must be preserved: an earlier regex-based normalizer
-- stripped them, turning max_attempts into maxattempts and rejecting the
-- valid `CHECK ((attempts <= max_attempts))` definition.
create or replace function private.is_attempts_limit_constraint(p_definition text)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_norm text;
begin
  if p_definition is null then
    return false;
  end if;

  v_norm := lower(p_definition);
  v_norm := translate(v_norm, E' \t\r\n()"', '');
  v_norm := replace(v_norm, 'check', '');
  v_norm := replace(v_norm, 'notvalid', '');
  v_norm := replace(v_norm, 'noinherit', '');
  v_norm := replace(v_norm, 'pg_catalog.', '');
  v_norm := replace(v_norm, 'public.', '');
  v_norm := replace(v_norm, 'embedding_jobs.', '');
  v_norm := replace(v_norm, '::smallint', '');
  v_norm := replace(v_norm, '::integer', '');
  v_norm := replace(v_norm, '::bigint', '');
  v_norm := replace(v_norm, '::int2', '');
  v_norm := replace(v_norm, '::int4', '');
  v_norm := replace(v_norm, '::int8', '');

  return v_norm in ('attempts<=max_attempts', 'max_attempts>=attempts');
end;
$$;

do $$
declare
  v_def text;
  v_column_count integer;
begin
  select count(*)
    into v_column_count
    from pg_catalog.pg_attribute
    where attrelid = 'public.embedding_jobs'::regclass
      and attname in ('attempts', 'max_attempts')
      and not attisdropped;

  if v_column_count <> 2 then
    raise exception
      'public.embedding_jobs already exists but is missing attempts and/or max_attempts. Review the existing table manually before applying Phase 5.';
  end if;

  select pg_catalog.pg_get_constraintdef(c.oid)
    into v_def
    from pg_catalog.pg_constraint c
    where c.conrelid = 'public.embedding_jobs'::regclass
      and c.conname = 'embedding_jobs_attempts_check';

  if v_def is null then
    alter table public.embedding_jobs
      add constraint embedding_jobs_attempts_check check (attempts <= max_attempts);
  elsif not private.is_attempts_limit_constraint(v_def) then
    raise exception
      'Existing constraint embedding_jobs_attempts_check has an unexpected definition: %. Expected CHECK (attempts <= max_attempts). Review and correct it manually before re-running Phase 5.',
      v_def;
  end if;
end
$$;

comment on table public.embedding_jobs is
  'Durable background embedding jobs. One row per resource/model/version; worker access is service-role-only RPCs.';

create index if not exists embedding_jobs_claim_idx
  on public.embedding_jobs (status, available_at);
create index if not exists embedding_jobs_owner_status_idx
  on public.embedding_jobs (user_id, status);
create index if not exists embedding_jobs_stale_lock_idx
  on public.embedding_jobs (lock_expires_at)
  where status = 'processing';

drop trigger if exists embedding_jobs_set_updated_at on public.embedding_jobs;
create trigger embedding_jobs_set_updated_at
  before update on public.embedding_jobs
  for each row execute function private.set_updated_at();

-- Lock down embedding and search-index tables completely for API roles.
alter table public.resource_search_index enable row level security;
alter table public.resource_embeddings enable row level security;
alter table public.embedding_jobs enable row level security;

revoke all on table public.resource_search_index from public, anon, authenticated, service_role;
revoke all on table public.resource_embeddings from public, anon, authenticated, service_role;
revoke all on table public.embedding_jobs from public, anon, authenticated, service_role;

-- No policies are created on purpose. Only hardened SECURITY DEFINER RPCs and
-- trigger functions touch these tables.

-- Private helpers ------------------------------------------------------------

-- Canonical stored metadata text for embeddings. Never fetches or scrapes
-- external content: only fields already stored on the resource plus its tag
-- and collection names are included. Truncated to a safe input size.
create or replace function private.resource_embedding_content(p_resource_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select left(
    concat_ws(
      E'\n',
      'Title: ' || coalesce(nullif(btrim(r.title), ''), ''),
      'Description: ' || coalesce(nullif(btrim(r.description), ''), ''),
      'Type: ' || coalesce(r.resource_type, ''),
      'Platform: ' || coalesce(r.platform, ''),
      'URL: ' || coalesce(r.original_url, ''),
      'Tags: ' || coalesce(
        (
          select string_agg(t.name, ', ' order by t.name)
          from public.resource_tags rt
          join public.tags t on t.id = rt.tag_id and t.user_id = rt.user_id
          where rt.resource_id = r.id
        ),
        ''
      ),
      'Collections: ' || coalesce(
        (
          select string_agg(c.name, ', ' order by c.name)
          from public.resource_collections rc
          join public.collections c on c.id = rc.collection_id and c.user_id = rc.user_id
          where rc.resource_id = r.id
        ),
        ''
      )
    ),
    6000
  )
  from public.resources r
  where r.id = p_resource_id;
$$;

create or replace function private.resource_embedding_hash(p_content text)
returns text
language sql
immutable
set search_path = ''
as $$
  select encode(sha256(convert_to(coalesce(p_content, ''), 'UTF8')), 'hex');
$$;

-- Safe tsquery builder. Strips all tsquery syntax, splits into alphanumeric
-- tokens, limits count/length and builds an AND query with prefix matching.
-- Empty or malformed input returns NULL instead of raising.
create or replace function private.build_search_tsquery(p_query text)
returns tsquery
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_tokens text[];
  v_expression text;
begin
  if p_query is null or btrim(p_query) = '' then
    return null;
  end if;

  select array_agg(left(tokens.token, 64))
    into v_tokens
    from (
      select t.token
      from unnest(
        regexp_split_to_array(lower(left(p_query, 200)), '[^[:alnum:]]+')
      ) as t(token)
      where t.token <> ''
      limit 10
    ) tokens;

  if v_tokens is null or array_length(v_tokens, 1) = 0 then
    return null;
  end if;

  select string_agg(t.token || ':*', ' & ')
    into v_expression
    from unnest(v_tokens) as t(token);

  return to_tsquery('simple'::regconfig, v_expression);
exception
  when others then
    return null;
end;
$$;

-- Refresh the full-text document for one resource. Runs as the function owner
-- so it can aggregate tags and collections even though the caller may be a
-- trigger fired in a user request.
create or replace function private.refresh_resource_search_document(p_resource_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.resource_search_index as s (resource_id, user_id, search_vector, updated_at)
  select
    r.id,
    r.user_id,
    setweight(to_tsvector('simple'::regconfig, coalesce(r.title, '')), 'A')
      || setweight(
        to_tsvector(
          'simple'::regconfig,
          coalesce(
            (
              select string_agg(t.name, ' ')
              from public.resource_tags rt
              join public.tags t on t.id = rt.tag_id and t.user_id = rt.user_id
              where rt.resource_id = r.id
            ),
            ''
          )
        ),
        'A'
      )
      || setweight(
        to_tsvector(
          'simple'::regconfig,
          coalesce(
            (
              select string_agg(c.name, ' ')
              from public.resource_collections rc
              join public.collections c on c.id = rc.collection_id and c.user_id = rc.user_id
              where rc.resource_id = r.id
            ),
            ''
          )
        ),
        'B'
      )
      || setweight(to_tsvector('simple'::regconfig, coalesce(r.description, '')), 'C')
      || setweight(
        to_tsvector(
          'simple'::regconfig,
          coalesce(r.original_url, '')
            || ' '
            || coalesce(r.resource_type, '')
            || ' '
            || coalesce(r.platform, '')
        ),
        'D'
      ),
    now()
  from public.resources r
  where r.id = p_resource_id
  on conflict (resource_id) do update
    set user_id = excluded.user_id,
        search_vector = excluded.search_vector,
        updated_at = now();

  if not found then
    delete from public.resource_search_index s where s.resource_id = p_resource_id;
  end if;
end;
$$;

-- Queue or refresh one embedding job for a resource/provider/model/version.
-- Defaults point at the active Phase 5 embedding contract; callers that add a
-- future model pass explicit values (see enqueue_embedding_jobs_for_model).
-- - Existing ready embedding with the same content hash: no-op (and stale jobs
--   are removed) so unrelated edits never trigger a provider call.
-- - Changed content: marks the embedding pending and resets/creates one job.
-- - Existing queued/processing job with the same hash: no duplicate job.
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
  if p_provider is null
     or p_provider not in ('google_gemini')
     or p_model is null
     or char_length(btrim(p_model)) not between 1 and 120
     or p_embedding_version is null
     or p_embedding_version < 1
     or p_dimensions is null
     or p_dimensions <> 768 then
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
    available_at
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
    now()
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
    where j.content_hash <> excluded.content_hash
       or j.status in ('failed', 'completed')
       or (j.status = 'processing' and j.content_hash <> excluded.content_hash);
end;
$$;

create or replace function private.refresh_resource_indexes(p_resource_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.refresh_resource_search_document(p_resource_id);
  perform private.queue_embedding_for_resource(p_resource_id);
end;
$$;

-- Trigger functions ----------------------------------------------------------

create or replace function private.resources_refresh_indexes_after_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.refresh_resource_indexes(new.id);
  return new;
end;
$$;

create or replace function private.resource_links_refresh_indexes()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    perform private.refresh_resource_indexes(old.resource_id);
    return old;
  end if;
  perform private.refresh_resource_indexes(new.resource_id);
  return new;
end;
$$;

create or replace function private.tags_refresh_resource_indexes()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_resource_id uuid;
begin
  for v_resource_id in
    select distinct rt.resource_id
    from public.resource_tags rt
    where rt.tag_id = new.id
    order by rt.resource_id
  loop
    perform private.refresh_resource_indexes(v_resource_id);
  end loop;
  return new;
end;
$$;

create or replace function private.collections_refresh_resource_indexes()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_resource_id uuid;
begin
  for v_resource_id in
    select distinct rc.resource_id
    from public.resource_collections rc
    where rc.collection_id = new.id
    order by rc.resource_id
  loop
    perform private.refresh_resource_indexes(v_resource_id);
  end loop;
  return new;
end;
$$;

drop trigger if exists resources_refresh_indexes_after_insert on public.resources;
create trigger resources_refresh_indexes_after_insert
  after insert on public.resources
  for each row execute function private.resources_refresh_indexes_after_change();

drop trigger if exists resources_refresh_indexes_after_update on public.resources;
create trigger resources_refresh_indexes_after_update
  after update of title, description, original_url, platform, resource_type on public.resources
  for each row execute function private.resources_refresh_indexes_after_change();

drop trigger if exists resource_tags_refresh_indexes on public.resource_tags;
create trigger resource_tags_refresh_indexes
  after insert or delete on public.resource_tags
  for each row execute function private.resource_links_refresh_indexes();

drop trigger if exists resource_collections_refresh_indexes on public.resource_collections;
create trigger resource_collections_refresh_indexes
  after insert or delete on public.resource_collections
  for each row execute function private.resource_links_refresh_indexes();

drop trigger if exists tags_refresh_indexes on public.tags;
create trigger tags_refresh_indexes
  after update of name on public.tags
  for each row execute function private.tags_refresh_resource_indexes();

drop trigger if exists collections_refresh_indexes on public.collections;
create trigger collections_refresh_indexes
  after update of name on public.collections
  for each row execute function private.collections_refresh_resource_indexes();

-- Backfill existing resources without calling any provider.
do $$
declare
  v_resource record;
begin
  for v_resource in select r.id from public.resources r order by r.id loop
    perform private.refresh_resource_indexes(v_resource.id);
  end loop;
end;
$$;

-- Worker RPCs (service_role only) -------------------------------------------

-- Operator helper for a future embedding model/version change: queues jobs for
-- every resource that does not yet have a ready embedding for the given model.
-- The current vector column is fixed at 768 dimensions; a different dimension
-- requires a dedicated migration rather than a runtime model swap.
create or replace function public.enqueue_embedding_jobs_for_model(
  p_provider text,
  p_model text,
  p_embedding_version smallint,
  p_dimensions smallint default 768
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_resource_id uuid;
  v_count integer := 0;
begin
  if p_provider is null
     or p_provider not in ('google_gemini')
     or p_model is null
     or char_length(btrim(p_model)) not between 1 and 120
     or p_embedding_version is null
     or p_embedding_version < 1
     or p_dimensions is null
     or p_dimensions <> 768 then
    raise exception 'Unsupported embedding configuration' using errcode = '22023';
  end if;

  for v_resource_id in
    select r.id
    from public.resources r
    where not exists (
      select 1
      from public.resource_embeddings e
      where e.resource_id = r.id
        and e.provider = p_provider
        and e.model = p_model
        and e.embedding_version = p_embedding_version
        and e.status = 'ready'
    )
    order by r.id
  loop
    perform private.queue_embedding_for_resource(
      v_resource_id,
      p_provider,
      p_model,
      p_embedding_version,
      p_dimensions
    );
    v_count := v_count + 1;
  end loop;

  return v_count;
end;
$$;

-- Claims a bounded batch of queued jobs with FOR UPDATE SKIP LOCKED. Also
-- recovers stale processing locks: retries when attempts remain, otherwise
-- marks the job and embedding failed with the safe code 'stale_lock'.
-- p_user_id optionally scopes claims to one verified user (used by the
-- best-effort post-save processor); NULL claims across users for a worker.
create or replace function public.claim_embedding_jobs(
  p_worker_id text,
  p_limit integer default 5,
  p_user_id uuid default null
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
  v_stale record;
begin
  -- Recover expired processing locks first.
  for v_stale in
    select j.id, j.user_id, j.resource_id, j.provider, j.model, j.embedding_version, j.content_hash, j.attempts, j.max_attempts
    from public.embedding_jobs j
    where j.status = 'processing'
      and j.lock_expires_at is not null
      and j.lock_expires_at < now()
      and (p_user_id is null or j.user_id = p_user_id)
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
    where j.status = 'queued'
      and j.available_at <= now()
      and j.attempts < j.max_attempts
      and (p_user_id is null or j.user_id = p_user_id)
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

-- Stores a completed embedding only when the job still holds its lock and the
-- resource content hash has not changed while the provider call was running.
-- Returns 'completed', 'requeued' (content changed) or 'ignored' (stale lock).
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

  if not found or v_job.status <> 'processing' or v_job.lock_token is distinct from p_lock_token then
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

-- Records a safe failure code. Retryable provider/network failures are retried
-- with bounded exponential-ish backoff until max_attempts; credential/config
-- and request errors fail immediately so semantic search can degrade safely.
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

  if not found or v_job.status <> 'processing' or v_job.lock_token is distinct from p_lock_token then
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

-- Search RPCs (authenticated only) ------------------------------------------

-- Keyword full-text search with GIN-backed tsvector matching and relevance
-- ranking. Uses all caller-owned filters and returns only ids/scores.
create or replace function public.search_resources_keyword(
  p_query text,
  p_type text default null,
  p_collection_id uuid default null,
  p_tag_id uuid default null,
  p_favorites_only boolean default false,
  p_status text default 'all',
  p_saved_from timestamptz default null,
  p_saved_to timestamptz default null,
  p_sort text default 'relevance',
  p_limit integer default 24,
  p_offset integer default 0
)
returns table (resource_id uuid, score double precision, total_count bigint)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_tsq tsquery;
  v_limit integer := least(greatest(coalesce(p_limit, 24), 1), 48);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
  v_status text := coalesce(p_status, 'all');
begin
  if v_user_id is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;

  v_tsq := private.build_search_tsquery(p_query);
  if v_tsq is null then
    return;
  end if;

  return query
  with filtered as (
    select
      r.id,
      r.saved_at,
      r.updated_at,
      r.title,
      r.original_url,
      s.search_vector
    from public.resources r
    join public.resource_search_index s
      on s.resource_id = r.id and s.user_id = r.user_id
    where r.user_id = v_user_id
      and s.search_vector @@ v_tsq
      and (p_type is null or p_type = 'all' or r.resource_type = p_type)
      and (
        p_collection_id is null
        or exists (
          select 1 from public.resource_collections rc
          where rc.resource_id = r.id
            and rc.collection_id = p_collection_id
            and rc.user_id = v_user_id
        )
      )
      and (
        p_tag_id is null
        or exists (
          select 1 from public.resource_tags rt
          where rt.resource_id = r.id
            and rt.tag_id = p_tag_id
            and rt.user_id = v_user_id
        )
      )
      and (not coalesce(p_favorites_only, false) or r.is_favorite)
      and (
        case v_status
          when 'all' then r.status <> 'archived'
          when 'active' then r.status <> 'archived'
          else r.status = v_status
        end
      )
      and (p_saved_from is null or r.saved_at >= p_saved_from)
      and (p_saved_to is null or r.saved_at < p_saved_to)
  ),
  ranked as (
    select
      f.id,
      ts_rank_cd(f.search_vector, v_tsq)::double precision as score,
      count(*) over () as total_count
    from filtered f
  )
  select rk.id, rk.score, rk.total_count
  from ranked rk
  join public.resources r on r.id = rk.id
  order by
    case when p_sort = 'oldest' then r.saved_at end asc nulls last,
    case when p_sort = 'newest' then r.saved_at end desc nulls last,
    case when p_sort = 'updated' then r.updated_at end desc nulls last,
    case when p_sort = 'title' then lower(coalesce(nullif(btrim(r.title), ''), r.original_url)) end asc nulls last,
    case when p_sort not in ('oldest', 'newest', 'updated', 'title') then rk.score end desc nulls last,
    r.saved_at desc,
    rk.id asc
  limit v_limit offset v_offset;
end;
$$;

-- Semantic cosine-similarity search over the caller's ready embeddings for the
-- active provider/model/version. No vector is ever returned to the client.
create or replace function public.search_resources_semantic(
  p_query_embedding text,
  p_provider text,
  p_model text,
  p_embedding_version smallint,
  p_type text default null,
  p_collection_id uuid default null,
  p_tag_id uuid default null,
  p_favorites_only boolean default false,
  p_status text default 'all',
  p_saved_from timestamptz default null,
  p_saved_to timestamptz default null,
  p_sort text default 'relevance',
  p_limit integer default 24,
  p_offset integer default 0
)
returns table (resource_id uuid, score double precision, total_count bigint)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_query extensions.vector(768);
  v_limit integer := least(greatest(coalesce(p_limit, 24), 1), 48);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
  v_status text := coalesce(p_status, 'all');
begin
  if v_user_id is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;

  if p_query_embedding is null or char_length(p_query_embedding) > 100000 then
    return;
  end if;

  begin
    v_query := p_query_embedding::extensions.vector(768);
  exception
    when others then
      return;
  end;

  if v_query is null then
    return;
  end if;

  return query
  with candidates as (
    select
      e.resource_id,
      (1 - (e.embedding operator(extensions.<=>) v_query))::double precision as score
    from public.resource_embeddings e
    join public.resources r
      on r.id = e.resource_id and r.user_id = e.user_id
    where e.user_id = v_user_id
      and e.status = 'ready'
      and e.embedding is not null
      and e.provider = p_provider
      and e.model = p_model
      and e.embedding_version = p_embedding_version
      and (p_type is null or p_type = 'all' or r.resource_type = p_type)
      and (
        p_collection_id is null
        or exists (
          select 1 from public.resource_collections rc
          where rc.resource_id = r.id
            and rc.collection_id = p_collection_id
            and rc.user_id = v_user_id
        )
      )
      and (
        p_tag_id is null
        or exists (
          select 1 from public.resource_tags rt
          where rt.resource_id = r.id
            and rt.tag_id = p_tag_id
            and rt.user_id = v_user_id
        )
      )
      and (not coalesce(p_favorites_only, false) or r.is_favorite)
      and (
        case v_status
          when 'all' then r.status <> 'archived'
          when 'active' then r.status <> 'archived'
          else r.status = v_status
        end
      )
      and (p_saved_from is null or r.saved_at >= p_saved_from)
      and (p_saved_to is null or r.saved_at < p_saved_to)
  ),
  counted as (
    select c.resource_id, c.score, count(*) over () as total_count
    from candidates c
  )
  select cc.resource_id, cc.score, cc.total_count
  from counted cc
  join public.resources r on r.id = cc.resource_id
  order by
    case when p_sort = 'oldest' then r.saved_at end asc nulls last,
    case when p_sort = 'newest' then r.saved_at end desc nulls last,
    case when p_sort = 'updated' then r.updated_at end desc nulls last,
    case when p_sort = 'title' then lower(coalesce(nullif(btrim(r.title), ''), r.original_url)) end asc nulls last,
    case when p_sort not in ('oldest', 'newest', 'updated', 'title') then cc.score end desc nulls last,
    r.saved_at desc,
    cc.resource_id asc
  limit v_limit offset v_offset;
end;
$$;

-- Hybrid reciprocal rank fusion (RRF, k = 60) over the top 100 keyword and top
-- 100 semantic candidates. Deduplicates by resource id, keeps deterministic
-- tie-breakers and degrades to keyword-only ranking when no query embedding is
-- supplied. Candidate lists are bounded to keep growing libraries predictable.
create or replace function public.search_resources_hybrid(
  p_query text,
  p_query_embedding text,
  p_provider text,
  p_model text,
  p_embedding_version smallint,
  p_type text default null,
  p_collection_id uuid default null,
  p_tag_id uuid default null,
  p_favorites_only boolean default false,
  p_status text default 'all',
  p_saved_from timestamptz default null,
  p_saved_to timestamptz default null,
  p_sort text default 'relevance',
  p_limit integer default 24,
  p_offset integer default 0
)
returns table (resource_id uuid, score double precision, total_count bigint)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_tsq tsquery;
  v_query extensions.vector(768);
  v_limit integer := least(greatest(coalesce(p_limit, 24), 1), 48);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
  v_status text := coalesce(p_status, 'all');
  v_candidate_limit constant integer := 100;
begin
  if v_user_id is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;

  v_tsq := private.build_search_tsquery(p_query);

  if p_query_embedding is not null and char_length(p_query_embedding) <= 100000 then
    begin
      v_query := p_query_embedding::extensions.vector(768);
    exception
      when others then
        v_query := null;
    end;
  end if;

  return query
  with filtered as (
    select
      r.id,
      r.saved_at,
      r.updated_at,
      r.title,
      r.original_url,
      r.is_favorite,
      r.status,
      r.resource_type,
      s.search_vector
    from public.resources r
    left join public.resource_search_index s
      on s.resource_id = r.id and s.user_id = r.user_id
    where r.user_id = v_user_id
      and (p_type is null or p_type = 'all' or r.resource_type = p_type)
      and (
        p_collection_id is null
        or exists (
          select 1 from public.resource_collections rc
          where rc.resource_id = r.id
            and rc.collection_id = p_collection_id
            and rc.user_id = v_user_id
        )
      )
      and (
        p_tag_id is null
        or exists (
          select 1 from public.resource_tags rt
          where rt.resource_id = r.id
            and rt.tag_id = p_tag_id
            and rt.user_id = v_user_id
        )
      )
      and (not coalesce(p_favorites_only, false) or r.is_favorite)
      and (
        case v_status
          when 'all' then r.status <> 'archived'
          when 'active' then r.status <> 'archived'
          else r.status = v_status
        end
      )
      and (p_saved_from is null or r.saved_at >= p_saved_from)
      and (p_saved_to is null or r.saved_at < p_saved_to)
  ),
  keyword_matches as (
    select
      km.resource_id,
      row_number() over (
        order by km.rank desc, km.saved_at desc, km.resource_id asc
      ) as keyword_position
    from (
      select
        f.id as resource_id,
        ts_rank_cd(f.search_vector, v_tsq) as rank,
        f.saved_at
      from filtered f
      where v_tsq is not null
        and f.search_vector @@ v_tsq
      order by ts_rank_cd(f.search_vector, v_tsq) desc, f.saved_at desc, f.id asc
      limit v_candidate_limit
    ) km
  ),
  semantic_matches as (
    select
      sm.resource_id,
      row_number() over (
        order by sm.distance asc, sm.resource_id asc
      ) as semantic_position
    from (
      select
        e.resource_id,
        (e.embedding operator(extensions.<=>) v_query) as distance
      from public.resource_embeddings e
      join filtered f on f.id = e.resource_id
      where v_query is not null
        and e.user_id = v_user_id
        and e.status = 'ready'
        and e.embedding is not null
        and e.provider = p_provider
        and e.model = p_model
        and e.embedding_version = p_embedding_version
      order by e.embedding operator(extensions.<=>) v_query, e.resource_id asc
      limit v_candidate_limit
    ) sm
  ),
  combined as (
    select
      coalesce(k.resource_id, s.resource_id) as resource_id,
      (
        coalesce(1.0 / (60 + k.keyword_position), 0.0)
        + coalesce(1.0 / (60 + s.semantic_position), 0.0)
      )::double precision as score,
      k.keyword_position,
      s.semantic_position
    from keyword_matches k
    full outer join semantic_matches s on s.resource_id = k.resource_id
  ),
  counted as (
    select c.*, count(*) over () as total_count
    from combined c
  )
  select cc.resource_id, cc.score, cc.total_count
  from counted cc
  join public.resources r on r.id = cc.resource_id
  order by
    case when p_sort = 'oldest' then r.saved_at end asc nulls last,
    case when p_sort = 'newest' then r.saved_at end desc nulls last,
    case when p_sort = 'updated' then r.updated_at end desc nulls last,
    case when p_sort = 'title' then lower(coalesce(nullif(btrim(r.title), ''), r.original_url)) end asc nulls last,
    case when p_sort not in ('oldest', 'newest', 'updated', 'title') then cc.score end desc nulls last,
    cc.keyword_position asc nulls last,
    cc.semantic_position asc nulls last,
    r.saved_at desc,
    cc.resource_id asc
  limit v_limit offset v_offset;
end;
$$;

-- Safe aggregate embedding status for the signed-in user. Returns no vectors,
-- no job payloads and no other users' data.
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
        and j.provider = p_provider
        and j.model = p_model
        and j.embedding_version = p_embedding_version
        and j.status = 'queued'
    ) as queued_jobs,
    (
      select count(*) from public.embedding_jobs j
      where j.user_id = v_user_id
        and j.provider = p_provider
        and j.model = p_model
        and j.embedding_version = p_embedding_version
        and j.status = 'processing'
    ) as running_jobs,
    (
      select count(*) from public.embedding_jobs j
      where j.user_id = v_user_id
        and j.provider = p_provider
        and j.model = p_model
        and j.embedding_version = p_embedding_version
        and j.status = 'failed'
    ) as failed_jobs,
    (
      select j.last_error_code
      from public.embedding_jobs j
      where j.user_id = v_user_id
        and j.provider = p_provider
        and j.model = p_model
        and j.embedding_version = p_embedding_version
        and j.status = 'failed'
      order by j.last_error_at desc nulls last, j.updated_at desc
      limit 1
    ) as last_failure_code;
end;
$$;

-- Re-queues failed jobs for the signed-in user (for example after saving a new
-- Gemini key). Does not call a provider; the background worker picks them up.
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

-- Function privileges --------------------------------------------------------
revoke all on function private.resource_embedding_content(uuid) from public, anon, authenticated, service_role;
revoke all on function private.resource_embedding_hash(text) from public, anon, authenticated, service_role;
revoke all on function private.build_search_tsquery(text) from public, anon, authenticated, service_role;
revoke all on function private.refresh_resource_search_document(uuid) from public, anon, authenticated, service_role;
revoke all on function private.queue_embedding_for_resource(uuid, text, text, smallint, smallint) from public, anon, authenticated, service_role;
revoke all on function private.refresh_resource_indexes(uuid) from public, anon, authenticated, service_role;
revoke all on function private.resources_refresh_indexes_after_change() from public, anon, authenticated, service_role;
revoke all on function private.resource_links_refresh_indexes() from public, anon, authenticated, service_role;
revoke all on function private.tags_refresh_resource_indexes() from public, anon, authenticated, service_role;
revoke all on function private.collections_refresh_resource_indexes() from public, anon, authenticated, service_role;

revoke all on function public.enqueue_embedding_jobs_for_model(text, text, smallint, smallint) from public, anon, authenticated, service_role;
revoke all on function public.claim_embedding_jobs(text, integer, uuid) from public, anon, authenticated, service_role;
revoke all on function public.complete_embedding_job(uuid, uuid, text) from public, anon, authenticated, service_role;
revoke all on function public.fail_embedding_job(uuid, uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.enqueue_embedding_jobs_for_model(text, text, smallint, smallint) to service_role;
grant execute on function public.claim_embedding_jobs(text, integer, uuid) to service_role;
grant execute on function public.complete_embedding_job(uuid, uuid, text) to service_role;
grant execute on function public.fail_embedding_job(uuid, uuid, text) to service_role;

revoke all on function public.search_resources_keyword(text, text, uuid, uuid, boolean, text, timestamptz, timestamptz, text, integer, integer) from public, anon, authenticated, service_role;
revoke all on function public.search_resources_semantic(text, text, text, smallint, text, uuid, uuid, boolean, text, timestamptz, timestamptz, text, integer, integer) from public, anon, authenticated, service_role;
revoke all on function public.search_resources_hybrid(text, text, text, text, smallint, text, uuid, uuid, boolean, text, timestamptz, timestamptz, text, integer, integer) from public, anon, authenticated, service_role;
revoke all on function public.get_my_embedding_status(text, text, smallint) from public, anon, authenticated, service_role;
revoke all on function public.retry_failed_embedding_jobs_for_me(text, text, smallint) from public, anon, authenticated, service_role;

grant execute on function public.search_resources_keyword(text, text, uuid, uuid, boolean, text, timestamptz, timestamptz, text, integer, integer) to authenticated;
grant execute on function public.search_resources_semantic(text, text, text, smallint, text, uuid, uuid, boolean, text, timestamptz, timestamptz, text, integer, integer) to authenticated;
grant execute on function public.search_resources_hybrid(text, text, text, text, smallint, text, uuid, uuid, boolean, text, timestamptz, timestamptz, text, integer, integer) to authenticated;
grant execute on function public.get_my_embedding_status(text, text, smallint) to authenticated;
grant execute on function public.retry_failed_embedding_jobs_for_me(text, text, smallint) to authenticated;
