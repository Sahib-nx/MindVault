-- MindVault Phase 8 — controlled resource sharing
-- ---------------------------------------------------------------------------
-- Adds one new table and one anonymous read RPC. It does not alter or delete
-- any Phase 1-7 table, row, policy or function.
--
-- public.resource_shares
-- - One row per share link created by a signed-in owner for one of their own
--   resources. Links are private by default and only exist after an explicit
--   create action.
-- - Only a SHA-256 hex hash of the random share token is stored. The raw token
--   is never written to the database and is shown to the owner only once.
-- - A composite foreign key (resource_id, user_id) references resources
--   (id, user_id) with ON DELETE CASCADE, so a share can never point at
--   another user's resource and deleting the resource removes its links.
-- - Expiry is optional; revoked_at disables a link immediately. No owner
--   delete grant is issued: revoking keeps an audit row without exposing the
--   token. Deleting the resource or account cascades the row away.
-- - RLS is enabled with owner-only select/insert/update policies. Table
--   privileges are revoked from PUBLIC, anon, authenticated and service_role;
--   authenticated receives only column-level grants that never include
--   token_hash, and update is limited to revoked_at.
--
-- public.get_shared_resource(p_token_hash text)
-- - SECURITY DEFINER with an empty search_path, callable by anon and
--   authenticated because share links are public read-only pages.
-- - Accepts only a 64-character lowercase hex hash, rejects revoked or expired
--   rows, and returns only the whitelisted public fields: title, url,
--   description, resource_type and platform. It never returns user id, owner
--   email/profile, resource/share ids, notes, highlights, collections, tags,
--   other resources, embeddings, original private fields or token hashes.
-- - Invalid, expired and revoked links all return zero rows, so the
--   application can show one generic unavailable state without revealing
--   whether a resource or share exists.
--
-- Safe to re-run: table and indexes use IF NOT EXISTS, policies are dropped
-- before creation, and the function uses CREATE OR REPLACE. No table or row is
-- dropped or deleted by this migration.
-- ---------------------------------------------------------------------------

create table if not exists public.resource_shares (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  resource_id uuid not null,
  token_hash text not null,
  expires_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  constraint resource_shares_token_hash_format
    check (token_hash ~ '^[0-9a-f]{64}$'),
  constraint resource_shares_token_hash_key
    unique (token_hash),
  constraint resource_shares_resource_owner_fkey
    foreign key (resource_id, user_id)
    references public.resources (id, user_id)
    on delete cascade
);

comment on table public.resource_shares is
  'Controlled read-only share links for individual resources. Stores SHA-256 token hashes only, never raw tokens.';
comment on column public.resource_shares.token_hash is
  'SHA-256 hex digest of the random share token. Raw tokens are never stored and cannot be recovered.';

create index if not exists resource_shares_owner_created_idx
  on public.resource_shares (user_id, created_at desc);
create index if not exists resource_shares_resource_owner_idx
  on public.resource_shares (resource_id, user_id);

-- Row Level Security ---------------------------------------------------------

alter table public.resource_shares enable row level security;

revoke all on table public.resource_shares from public, anon, authenticated, service_role;

-- token_hash is intentionally absent from the authenticated SELECT grant.
grant select (id, user_id, resource_id, expires_at, revoked_at, created_at)
  on table public.resource_shares to authenticated;
grant insert (user_id, resource_id, token_hash, expires_at)
  on table public.resource_shares to authenticated;
grant update (revoked_at)
  on table public.resource_shares to authenticated;

drop policy if exists "resource_shares_select_own" on public.resource_shares;
create policy "resource_shares_select_own"
  on public.resource_shares
  for select
  to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists "resource_shares_insert_own" on public.resource_shares;
create policy "resource_shares_insert_own"
  on public.resource_shares
  for insert
  to authenticated
  with check (
    user_id = (select auth.uid())
    and exists (
      select 1 from public.resources r
      where r.id = resource_id and r.user_id = (select auth.uid())
    )
  );

drop policy if exists "resource_shares_update_own" on public.resource_shares;
create policy "resource_shares_update_own"
  on public.resource_shares
  for update
  to authenticated
  using (user_id = (select auth.uid()) and revoked_at is null)
  with check (user_id = (select auth.uid()));

-- Public read-only RPC -------------------------------------------------------

create or replace function public.get_shared_resource(p_token_hash text)
returns table (
  title text,
  url text,
  description text,
  resource_type text,
  platform text
)
language sql
stable
security definer
set search_path = ''
as $$
  select
    coalesce(nullif(btrim(r.title), ''), 'Untitled resource')::text as title,
    r.original_url::text as url,
    nullif(btrim(r.description), '')::text as description,
    r.resource_type::text as resource_type,
    r.platform::text as platform
  from public.resource_shares s
  join public.resources r
    on r.id = s.resource_id
   and r.user_id = s.user_id
  where p_token_hash ~ '^[0-9a-f]{64}$'
    and s.token_hash = p_token_hash
    and s.revoked_at is null
    and (s.expires_at is null or s.expires_at > now())
  limit 1;
$$;

comment on function public.get_shared_resource(text) is
  'Returns only the whitelisted public fields of an active, non-expired shared resource for a token hash. Returns no rows for invalid, revoked or expired shares.';

revoke all on function public.get_shared_resource(text)
  from public, anon, authenticated, service_role;
grant execute on function public.get_shared_resource(text) to anon, authenticated;
