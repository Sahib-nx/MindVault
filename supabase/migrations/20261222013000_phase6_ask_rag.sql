-- MindVault Phase 6 — Ask MindVault (RAG) and provider-linked embeddings
-- ---------------------------------------------------------------------------
-- This migration does four things:
--
-- 1. Lets the Phase 5 embedding tables store BOTH verified embedding spaces:
--      google_gemini   / gemini-embedding-001        / 768 dims / v1
--      nvidia_nemotron / nvidia/nemotron-3.5-embed-1b / 768 dims / v1
--    NVIDIA Nemotron 3.5 Embed 1B is natively 2048-dimensional and supports
--    `dimensions` from 128 to 2048, so it is requested at 768 dimensions. The
--    stored vector column therefore stays vector(768) and no data is moved.
--    Vectors are never mixed: every embedding row records provider + model +
--    version, and the search RPCs filter on that triple.
--
-- 2. Adds an authenticated, ownership-scoped RPC that queues re-embedding of
--    the caller's resources when the active provider changes. Old-provider
--    embeddings are left in place until new ones are ready; they are simply
--    not part of the new embedding space.
--
-- 3. Adds conversation persistence for Ask MindVault: ai_conversations and
--    ai_messages, both protected by RLS and owner-only policies. No API
--    credentials, prompts or provider payloads are stored.
--
-- 4. Centralizes provider resolution in the database. Resource triggers now
--    queue the embedding space of the owner's active provider (read from
--    public.user_settings.preferred_ai_provider) instead of a fixed Gemini
--    default, and the worker claim RPC can be scoped to that one provider.
--
-- Safe to re-run: tables are created only when missing, constraints are
-- replaced by name, policies use drop-if-exists and functions use
-- create-or-replace.
-- ---------------------------------------------------------------------------

-- 0. Shared validation and active-provider resolution ----------------------

-- One place that decides which provider/model pairs are supported. Only the
-- exact verified spaces are accepted; a typo, an arbitrary model string or a
-- cross-provider pairing is rejected everywhere (queueing, enqueue helpers and
-- the authenticated re-queue RPC). Both spaces are stored at 768 dimensions.
create or replace function private.is_supported_embedding_space(
  p_provider text,
  p_model text,
  p_embedding_version smallint,
  p_dimensions smallint
)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(
    p_provider is not null
    and p_model is not null
    and p_embedding_version is not null
    and p_dimensions = 768
    and (
      (
        p_provider = 'google_gemini'
        and p_model = 'gemini-embedding-001'
        and p_embedding_version = 1
      )
      or (
        p_provider = 'nvidia_nemotron'
        and p_model = 'nvidia/nemotron-3.5-embed-1b'
        and p_embedding_version = 1
      )
    ),
    false
  );
$$;

-- Returns the owner's active embedding provider as stored in their settings.
-- A missing settings row, a NULL preference or any other value returns NULL:
-- MindVault treats "no provider selected" as "no active AI provider", so there
-- is no Gemini default in the database. Only the two canonical identifiers are
-- ever returned; they match AI_PROVIDER_IDS in src/lib/ai/types.ts.
create or replace function private.active_embedding_provider(p_user_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select us.preferred_ai_provider
  from public.user_settings us
  where us.user_id = p_user_id
    and us.preferred_ai_provider in ('google_gemini', 'nvidia_nemotron')
  limit 1;
$$;

-- Maps the active provider to its one verified embedding space. This is the
-- database equivalent of src/lib/embeddings/registry.ts. When the owner has no
-- active provider, the row is (null, null, 1, 768): callers must not queue an
-- embedding job for that result.
create or replace function private.active_embedding_space(p_user_id uuid)
returns table (
  provider text,
  model text,
  embedding_version smallint,
  dimensions smallint
)
language sql
stable
security definer
set search_path = ''
as $$
  with resolved as (
    select private.active_embedding_provider(p_user_id) as provider
  )
  select r.provider,
         case
           when r.provider = 'nvidia_nemotron' then 'nvidia/nemotron-3.5-embed-1b'
           when r.provider = 'google_gemini' then 'gemini-embedding-001'
           else null
         end::text as model,
         1::smallint as embedding_version,
         768::smallint as dimensions
  from resolved r;
$$;

-- 1. Provider-linked embedding spaces ---------------------------------------

alter table public.resource_embeddings
  drop constraint if exists resource_embeddings_provider_check;
alter table public.resource_embeddings
  add constraint resource_embeddings_provider_check
  check (provider in ('google_gemini', 'nvidia_nemotron'));

alter table public.embedding_jobs
  drop constraint if exists embedding_jobs_provider_check;
alter table public.embedding_jobs
  add constraint embedding_jobs_provider_check
  check (provider in ('google_gemini', 'nvidia_nemotron'));

comment on column public.resource_embeddings.dimensions is
  'Stored vector dimensions. Both verified embedding spaces are requested at 768 dimensions (Gemini output dimensionality / NVIDIA shortened output).';

-- Queue one resource embedding for either verified provider. The previous
-- definition accepted only Google Gemini. Content hashing, duplicate-job
-- prevention and retry state are unchanged.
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

-- Replaces the Phase 5 trigger helper. Search indexing is unchanged; the
-- embedding space now comes from the resource owner's active provider, so
-- resource creation, title/description/URL/type changes, tag changes and
-- collection changes all queue a job for the provider the user selected.
-- Every resource-writing path (including future ones) inherits this behavior
-- because it lives in the trigger, not in individual server actions.
--
-- When the owner has no active provider, the keyword search document is still
-- refreshed and no embedding job is queued (no implicit Gemini default).
create or replace function private.refresh_resource_indexes(p_resource_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid;
  v_space record;
begin
  perform private.refresh_resource_search_document(p_resource_id);

  select r.user_id into v_user_id from public.resources r where r.id = p_resource_id;
  if v_user_id is null then
    return;
  end if;

  select * into v_space from private.active_embedding_space(v_user_id);
  if v_space.provider is null
     or not private.is_supported_embedding_space(
       v_space.provider,
       v_space.model,
       v_space.embedding_version,
       v_space.dimensions
     ) then
    return;
  end if;

  perform private.queue_embedding_for_resource(
    p_resource_id,
    v_space.provider,
    v_space.model,
    v_space.embedding_version,
    v_space.dimensions
  );
end;
$$;

-- Operational helper for a provider/model change. Accepts both verified
-- providers; the vector column stays 768 dimensions because both spaces are
-- requested at that size.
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
  if not private.is_supported_embedding_space(
    p_provider,
    p_model,
    p_embedding_version,
    p_dimensions
  ) then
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

-- Queues re-embedding of the CALLER's resources for the newly active provider.
-- Ownership comes from auth.uid(); no user id is accepted from the client.
-- Old-provider rows are untouched, so a failed migration never loses valid
-- embeddings, and unchanged content is not queued twice.
create or replace function public.enqueue_my_embedding_jobs(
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
  v_user_id uuid := auth.uid();
  v_resource_id uuid;
  v_count integer := 0;
begin
  if v_user_id is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;

  -- Only the exact verified provider/model pairs are accepted. Unsupported
  -- identifiers and cross-provider pairings raise instead of queueing.
  if not private.is_supported_embedding_space(
    p_provider,
    p_model,
    p_embedding_version,
    p_dimensions
  ) then
    raise exception 'Unsupported embedding configuration' using errcode = '22023';
  end if;

  for v_resource_id in
    select r.id
    from public.resources r
    where r.user_id = v_user_id
      and not exists (
        select 1
        from public.resource_embeddings e
        where e.resource_id = r.id
          and e.user_id = v_user_id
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

-- 1b. Worker claims scoped to the active provider ---------------------------

-- Replaces the Phase 5 3-argument claim RPC with a provider-aware version.
-- The old signature is dropped first so a 3-argument named call is never
-- ambiguous; existing callers that pass only worker/limit/user still work and
-- keep the old "any provider" behavior through the default.
--
-- When p_provider is one of the two verified providers, only that provider's
-- jobs are claimed and recovered. Jobs of an older provider stay queued with
-- their own provider/model/version, are never processed as if they belonged to
-- the active provider, and never block the active provider's queue.
--
-- A user-scoped claim (p_user_id set) requires a provider. NULL therefore never
-- means "claim every provider for this user": with no active provider the
-- function returns no rows and leaves every job untouched. An operator claim
-- (p_user_id NULL) keeps the Phase 5 cross-user behaviour.
drop function if exists public.claim_embedding_jobs(text, integer, uuid);

-- Claims a bounded batch of queued jobs with FOR UPDATE SKIP LOCKED. Also
-- recovers stale processing locks: retries when attempts remain, otherwise
-- marks the job and embedding failed with the safe code 'stale_lock'.
-- p_user_id optionally scopes claims to one verified user; NULL claims across
-- users for a worker. p_provider optionally scopes claims to one provider.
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
  -- No active provider for a single user means no embedding work at all.
  if p_user_id is not null and v_provider is null then
    return;
  end if;

  -- Recover expired processing locks first, for the same scope.
  for v_stale in
    select j.id, j.user_id, j.resource_id, j.provider, j.model, j.embedding_version, j.content_hash, j.attempts, j.max_attempts
    from public.embedding_jobs j
    where j.status = 'processing'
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
    where j.status = 'queued'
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

-- 2. Ask MindVault conversation persistence ---------------------------------

create table if not exists public.ai_conversations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  title text not null default 'New conversation'
    constraint ai_conversations_title_check
    check (char_length(btrim(title)) between 1 and 120),
  provider text
    constraint ai_conversations_provider_check
    check (provider is null or provider in ('google_gemini', 'nvidia_nemotron')),
  model text
    constraint ai_conversations_model_check
    check (model is null or char_length(btrim(model)) between 1 and 120),
  last_message_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.ai_conversations is
  'Ask MindVault conversations. Owner-only through RLS; no credentials or prompts beyond user messages.';

create index if not exists ai_conversations_owner_recent_idx
  on public.ai_conversations (user_id, updated_at desc);

create table if not exists public.ai_messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null
    constraint ai_messages_conversation_fkey
    references public.ai_conversations (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  role text not null
    constraint ai_messages_role_check
    check (role in ('user', 'assistant')),
  content text not null
    constraint ai_messages_content_check
    check (char_length(btrim(content)) between 1 and 20000),
  provider text
    constraint ai_messages_provider_check
    check (provider is null or provider in ('google_gemini', 'nvidia_nemotron')),
  model text
    constraint ai_messages_model_check
    check (model is null or char_length(btrim(model)) between 1 and 120),
  retrieval_mode text
    constraint ai_messages_retrieval_mode_check
    check (retrieval_mode is null or retrieval_mode in ('hybrid', 'semantic', 'keyword')),
  citations jsonb not null default '[]'::jsonb
    constraint ai_messages_citations_check
    check (jsonb_typeof(citations) = 'array' and jsonb_array_length(citations) <= 24),
  created_at timestamptz not null default now()
);

comment on table public.ai_messages is
  'Ask MindVault messages. Citations are stored as safe resource metadata, never vectors or secrets.';

create index if not exists ai_messages_conversation_created_idx
  on public.ai_messages (conversation_id, created_at asc);
create index if not exists ai_messages_owner_created_idx
  on public.ai_messages (user_id, created_at desc);

drop trigger if exists ai_conversations_set_updated_at on public.ai_conversations;
create trigger ai_conversations_set_updated_at
  before update on public.ai_conversations
  for each row execute function private.set_updated_at();

alter table public.ai_conversations enable row level security;
alter table public.ai_messages enable row level security;

revoke all on table public.ai_conversations from public, anon, authenticated, service_role;
revoke all on table public.ai_messages from public, anon, authenticated, service_role;

grant select, insert, update, delete on table public.ai_conversations to authenticated;
grant select, insert, delete on table public.ai_messages to authenticated;

drop policy if exists ai_conversations_select_own on public.ai_conversations;
create policy ai_conversations_select_own on public.ai_conversations
  for select to authenticated using (user_id = auth.uid());

drop policy if exists ai_conversations_insert_own on public.ai_conversations;
create policy ai_conversations_insert_own on public.ai_conversations
  for insert to authenticated with check (user_id = auth.uid());

drop policy if exists ai_conversations_update_own on public.ai_conversations;
create policy ai_conversations_update_own on public.ai_conversations
  for update to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

drop policy if exists ai_conversations_delete_own on public.ai_conversations;
create policy ai_conversations_delete_own on public.ai_conversations
  for delete to authenticated using (user_id = auth.uid());

drop policy if exists ai_messages_select_own on public.ai_messages;
create policy ai_messages_select_own on public.ai_messages
  for select to authenticated
  using (
    user_id = auth.uid()
    and exists (
      select 1 from public.ai_conversations c
      where c.id = conversation_id and c.user_id = auth.uid()
    )
  );

drop policy if exists ai_messages_insert_own on public.ai_messages;
create policy ai_messages_insert_own on public.ai_messages
  for insert to authenticated
  with check (
    user_id = auth.uid()
    and exists (
      select 1 from public.ai_conversations c
      where c.id = conversation_id and c.user_id = auth.uid()
    )
  );

drop policy if exists ai_messages_delete_own on public.ai_messages;
create policy ai_messages_delete_own on public.ai_messages
  for delete to authenticated
  using (
    user_id = auth.uid()
    and exists (
      select 1 from public.ai_conversations c
      where c.id = conversation_id and c.user_id = auth.uid()
    )
  );

-- 3. Function privileges ----------------------------------------------------
revoke all on function private.is_supported_embedding_space(text, text, smallint, smallint) from public, anon, authenticated, service_role;
revoke all on function private.active_embedding_provider(uuid) from public, anon, authenticated, service_role;
revoke all on function private.active_embedding_space(uuid) from public, anon, authenticated, service_role;
revoke all on function private.refresh_resource_indexes(uuid) from public, anon, authenticated, service_role;
revoke all on function private.queue_embedding_for_resource(uuid, text, text, smallint, smallint) from public, anon, authenticated, service_role;
revoke all on function public.enqueue_embedding_jobs_for_model(text, text, smallint, smallint) from public, anon, authenticated, service_role;
revoke all on function public.enqueue_my_embedding_jobs(text, text, smallint, smallint) from public, anon, authenticated, service_role;
revoke all on function public.claim_embedding_jobs(text, integer, uuid, text) from public, anon, authenticated, service_role;

grant execute on function public.enqueue_embedding_jobs_for_model(text, text, smallint, smallint) to service_role;
grant execute on function public.enqueue_my_embedding_jobs(text, text, smallint, smallint) to authenticated;
grant execute on function public.claim_embedding_jobs(text, integer, uuid, text) to service_role;
