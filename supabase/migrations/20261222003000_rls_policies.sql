-- MindVault Phase 2 — Row Level Security, policies and table grants
-- ---------------------------------------------------------------------------
-- Strategy
-- - RLS is enabled on every user-owned table. There are no anonymous policies,
--   so nothing is publicly readable.
-- - Every policy is scoped to the authenticated role and compares the row's
--   owner column with auth.uid() from the verified session.
-- - (select auth.uid()) is used so Postgres evaluates it once per statement.
-- - Join tables additionally verify that both parents belong to the caller.
--   The composite foreign keys from the schema migration also enforce this at
--   the constraint level.
-- - Table grants are explicit: anon loses all access; authenticated receives
--   only the operations each policy allows.
-- - No SECURITY DEFINER helper is used in policies, which avoids recursive
--   policy evaluation and keeps every ownership check in plain SQL.
-- ---------------------------------------------------------------------------

alter table public.profiles enable row level security;
alter table public.user_settings enable row level security;
alter table public.collections enable row level security;
alter table public.resources enable row level security;
alter table public.tags enable row level security;
alter table public.resource_collections enable row level security;
alter table public.resource_tags enable row level security;

-- Table privileges -----------------------------------------------------------
revoke all on table public.profiles from public, anon, authenticated;
revoke all on table public.user_settings from public, anon, authenticated;
revoke all on table public.collections from public, anon, authenticated;
revoke all on table public.resources from public, anon, authenticated;
revoke all on table public.tags from public, anon, authenticated;
revoke all on table public.resource_collections from public, anon, authenticated;
revoke all on table public.resource_tags from public, anon, authenticated;

-- Helper functions are internal only. They stay callable by triggers
-- (trigger execution does not check EXECUTE grants) but not by API roles.
revoke all on function private.set_updated_at() from anon, authenticated;
revoke all on function private.enforce_collection_hierarchy() from anon, authenticated;
revoke all on function private.handle_new_user() from anon, authenticated;

grant select, update on table public.profiles to authenticated;
grant select, insert, update on table public.user_settings to authenticated;
grant select, insert, update, delete on table public.collections to authenticated;
grant select, insert, update, delete on table public.resources to authenticated;
grant select, insert, update, delete on table public.tags to authenticated;
grant select, insert, delete on table public.resource_collections to authenticated;
grant select, insert, delete on table public.resource_tags to authenticated;

-- A. profiles ----------------------------------------------------------------
create policy "profiles_select_own"
  on public.profiles
  for select
  to authenticated
  using (id = (select auth.uid()));

create policy "profiles_update_own"
  on public.profiles
  for update
  to authenticated
  using (id = (select auth.uid()))
  with check (id = (select auth.uid()));

-- Insert is intentionally not granted: profiles are created only by the
-- on_auth_user_created trigger. Delete happens through auth.users cascade.

-- B. user_settings -----------------------------------------------------------
create policy "user_settings_select_own"
  on public.user_settings
  for select
  to authenticated
  using (user_id = (select auth.uid()));

create policy "user_settings_insert_own"
  on public.user_settings
  for insert
  to authenticated
  with check (user_id = (select auth.uid()));

create policy "user_settings_update_own"
  on public.user_settings
  for update
  to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- C. collections -------------------------------------------------------------
create policy "collections_select_own"
  on public.collections
  for select
  to authenticated
  using (user_id = (select auth.uid()));

create policy "collections_insert_own"
  on public.collections
  for insert
  to authenticated
  with check (user_id = (select auth.uid()));

create policy "collections_update_own"
  on public.collections
  for update
  to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create policy "collections_delete_own"
  on public.collections
  for delete
  to authenticated
  using (user_id = (select auth.uid()));

-- D. resources ---------------------------------------------------------------
create policy "resources_select_own"
  on public.resources
  for select
  to authenticated
  using (user_id = (select auth.uid()));

create policy "resources_insert_own"
  on public.resources
  for insert
  to authenticated
  with check (user_id = (select auth.uid()));

create policy "resources_update_own"
  on public.resources
  for update
  to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create policy "resources_delete_own"
  on public.resources
  for delete
  to authenticated
  using (user_id = (select auth.uid()));

-- E. tags --------------------------------------------------------------------
create policy "tags_select_own"
  on public.tags
  for select
  to authenticated
  using (user_id = (select auth.uid()));

create policy "tags_insert_own"
  on public.tags
  for insert
  to authenticated
  with check (user_id = (select auth.uid()));

create policy "tags_update_own"
  on public.tags
  for update
  to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create policy "tags_delete_own"
  on public.tags
  for delete
  to authenticated
  using (user_id = (select auth.uid()));

-- F. resource_collections ----------------------------------------------------
create policy "resource_collections_select_own"
  on public.resource_collections
  for select
  to authenticated
  using (
    user_id = (select auth.uid())
    and exists (
      select 1 from public.resources r
      where r.id = resource_id and r.user_id = (select auth.uid())
    )
    and exists (
      select 1 from public.collections c
      where c.id = collection_id and c.user_id = (select auth.uid())
    )
  );

create policy "resource_collections_insert_own"
  on public.resource_collections
  for insert
  to authenticated
  with check (
    user_id = (select auth.uid())
    and exists (
      select 1 from public.resources r
      where r.id = resource_id and r.user_id = (select auth.uid())
    )
    and exists (
      select 1 from public.collections c
      where c.id = collection_id and c.user_id = (select auth.uid())
    )
  );

create policy "resource_collections_delete_own"
  on public.resource_collections
  for delete
  to authenticated
  using (user_id = (select auth.uid()));

-- G. resource_tags -----------------------------------------------------------
create policy "resource_tags_select_own"
  on public.resource_tags
  for select
  to authenticated
  using (
    user_id = (select auth.uid())
    and exists (
      select 1 from public.resources r
      where r.id = resource_id and r.user_id = (select auth.uid())
    )
    and exists (
      select 1 from public.tags t
      where t.id = tag_id and t.user_id = (select auth.uid())
    )
  );

create policy "resource_tags_insert_own"
  on public.resource_tags
  for insert
  to authenticated
  with check (
    user_id = (select auth.uid())
    and exists (
      select 1 from public.resources r
      where r.id = resource_id and r.user_id = (select auth.uid())
    )
    and exists (
      select 1 from public.tags t
      where t.id = tag_id and t.user_id = (select auth.uid())
    )
  );

create policy "resource_tags_delete_own"
  on public.resource_tags
  for delete
  to authenticated
  using (user_id = (select auth.uid()));
