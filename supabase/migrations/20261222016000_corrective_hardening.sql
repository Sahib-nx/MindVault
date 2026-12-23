-- MindVault — Corrective hardening migration
-- ---------------------------------------------------------------------------
-- Addresses findings from the Phase 1–8 database audit:
--
-- Fix A: public.enqueue_my_embedding_jobs now compares content_hash when
--   deciding whether an existing ready embedding can be skipped, so changed
--   content is re-queued on provider switch.
-- Fix B: ai_conversations gains a unique key on (id, user_id); ai_messages
--   gains a composite foreign key (conversation_id, user_id) referencing it.
-- Fix C: ai_conversations and ai_messages gain provider/model pairing
--   constraints matching the verified application registry
--   (src/lib/ai/registry.ts).
-- Fix D: private.is_attempts_limit_constraint(text) is explicitly revoked
--   from public, anon, authenticated and service_role.
-- Fix E: public.recommend_related_resources uses the schema-qualified
--   operator(extensions.<=>) for pgvector cosine distance.
--
-- Safe to re-run: uses DROP CONSTRAINT IF EXISTS / ADD CONSTRAINT, CREATE
-- OR REPLACE for functions, and DO blocks that validate existing data before
-- adding constraints. Constraint additions fail safely if existing records
-- violate new constraints.
-- ---------------------------------------------------------------------------

-- ===========================================================================
-- Fix D — Private helper privilege hardening
-- ===========================================================================
-- Explicitly revoke execute on the attempts-constraint guard from all roles.
-- It is already protected by REVOKE ALL ON SCHEMA private FROM public
-- (Phase 2, initial schema, line 25), but an explicit revocation is defense
-- in depth. The DO block in Phase 5 (lines 183-215) calls this function
-- internally as the table owner, which does not require an EXECUTE grant.
revoke all on function private.is_attempts_limit_constraint(text)
  from public, anon, authenticated, service_role;

-- ===========================================================================
-- Fix A — Embedding content-hash consistency in enqueue_my_embedding_jobs
-- ===========================================================================
-- Replaces the Phase 6 definition so that an existing ready embedding is
-- skipped only when its content_hash matches the current resource content.
-- Changed content becomes eligible for re-embedding. Unchanged content does
-- not generate unnecessary jobs or provider calls.
--
-- Preserved behaviors:
-- - Active-provider selection (resources filtered by the caller's ownership)
-- - Provider/model/version isolation (filters on provider/model/version)
-- - Existing job deduplication (handled by private.queue_embedding_for_resource)
-- - Background processing (still queues jobs for the worker)
-- - Existing ready embeddings are kept until replacements are successfully
--   generated (queue_embedding_for_resource creates pending rows; the old
--   ready row is replaced only on successful completion).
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

  -- Only the exact verified provider/model pairs are accepted.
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
          and e.content_hash = private.resource_embedding_hash(
            private.resource_embedding_content(r.id)
          )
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

-- ===========================================================================
-- Fix B — AI conversation ownership integrity
-- ===========================================================================
-- Validate existing data before adding constraints. Fail safely if any
-- message references a conversation owned by another user.
do $$
declare
  v_violations integer;
begin
  select count(*)
    into v_violations
  from public.ai_messages m
  left join public.ai_conversations c
    on c.id = m.conversation_id and c.user_id = m.user_id
  where c.id is null;

  if v_violations > 0 then
    raise exception
      'Cannot add composite ownership foreign key: % message(s) reference conversations owned by another user. Correct the data before applying this migration.',
      v_violations
    using errcode = '23514';
  end if;
end
$$;

-- Unique key supporting the composite foreign key. The primary key on id is
-- preserved; this unique constraint is the FK target and is trivially
-- satisfied because id is already unique.
alter table public.ai_conversations
  drop constraint if exists ai_conversations_id_user_id_key;
alter table public.ai_conversations
  add constraint ai_conversations_id_user_id_key unique (id, user_id);

-- Composite foreign key prevents messages from referencing another user's
-- conversation at the constraint level, not only through RLS. Cascading
-- deletion is preserved: deleting a conversation removes its messages.
alter table public.ai_messages
  drop constraint if exists ai_messages_conversation_owner_fkey;
alter table public.ai_messages
  add constraint ai_messages_conversation_owner_fkey
  foreign key (conversation_id, user_id)
  references public.ai_conversations (id, user_id)
  on delete cascade;

-- ===========================================================================
-- Fix C — Provider/model pairing validation
-- ===========================================================================
-- Validated against src/lib/ai/registry.ts:
--   google_gemini        -> gemini-3.5-flash-lite
--   nvidia_nemotron      -> nvidia/nemotron-3.5-lightning-30b-a3b
--
-- Existing single-column provider and model checks are preserved. A new
-- pairing constraint ensures that when both provider and model are set, they
-- form a verified pair. Answer-generation models are distinct from embedding
-- models; no embedding model identifiers are reused here.

-- Validate existing ai_conversations data first.
do $$
declare
  v_violations integer;
begin
  select count(*)
    into v_violations
  from public.ai_conversations
  where provider is not null
    and model is not null
    and not (
      (provider = 'google_gemini' and model = 'gemini-3.5-flash-lite')
      or (provider = 'nvidia_nemotron' and model = 'nvidia/nemotron-3.5-lightning-30b-a3b')
    );

  if v_violations > 0 then
    raise exception
      'Cannot add provider/model pairing constraint: % conversation(s) have an invalid provider/model pair. Correct the data before applying this migration.',
      v_violations
    using errcode = '23514';
  end if;
end
$$;

alter table public.ai_conversations
  drop constraint if exists ai_conversations_provider_model_pair_check;
alter table public.ai_conversations
  add constraint ai_conversations_provider_model_pair_check
  check (
    provider is null
    or model is null
    or (
      (provider = 'google_gemini' and model = 'gemini-3.5-flash-lite')
      or (provider = 'nvidia_nemotron' and model = 'nvidia/nemotron-3.5-lightning-30b-a3b')
    )
  );

-- Validate existing ai_messages data first.
do $$
declare
  v_violations integer;
begin
  select count(*)
    into v_violations
  from public.ai_messages
  where provider is not null
    and model is not null
    and not (
      (provider = 'google_gemini' and model = 'gemini-3.5-flash-lite')
      or (provider = 'nvidia_nemotron' and model = 'nvidia/nemotron-3.5-lightning-30b-a3b')
    );

  if v_violations > 0 then
    raise exception
      'Cannot add provider/model pairing constraint: % message(s) have an invalid provider/model pair. Correct the data before applying this migration.',
      v_violations
    using errcode = '23514';
  end if;
end
$$;

alter table public.ai_messages
  drop constraint if exists ai_messages_provider_model_pair_check;
alter table public.ai_messages
  add constraint ai_messages_provider_model_pair_check
  check (
    provider is null
    or model is null
    or (
      (provider = 'google_gemini' and model = 'gemini-3.5-flash-lite')
      or (provider = 'nvidia_nemotron' and model = 'nvidia/nemotron-3.5-lightning-30b-a3b')
    )
  );

-- ===========================================================================
-- Fix E — pgvector operator resolution in recommend_related_resources
-- ===========================================================================
-- Replaces the Phase 7 definition so the pgvector cosine-distance operator
-- is resolved through the extensions schema (operator(extensions.<=>)),
-- matching the pattern used by the Phase 5 search RPCs. This avoids
-- dependence on the default search path when pgvector is installed only in
-- the extensions schema.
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
