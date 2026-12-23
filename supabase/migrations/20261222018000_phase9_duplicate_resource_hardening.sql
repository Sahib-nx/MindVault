-- MindVault Phase 9 corrective hardening — atomic duplicate resource saves
-- ---------------------------------------------------------------------------
-- saveResourceAction checks for an existing resource by (user_id,
-- normalized_url) before inserting. Without a database uniqueness guarantee,
-- two concurrent saves can both pass the check and insert duplicate resources.
--
-- This migration adds a unique partial index on (user_id, normalized_url) for
-- non-null normalized URLs. It does not delete, merge or rewrite any resource,
-- tag, collection or link row.
--
-- Existing duplicate rows are handled fail-closed: if duplicate groups exist,
-- this migration raises a clear error before creating the index. It never
-- silently discards user data. Reconcile duplicates manually and rerun.
--
-- Diagnostic query (read-only):
--   select user_id,
--          normalized_url,
--          count(*) as copies,
--          array_agg(id order by saved_at, id) as resource_ids
--     from public.resources
--    where normalized_url is not null
--    group by user_id, normalized_url
--   having count(*) > 1
--    order by user_id, normalized_url;
--
-- Manual reconciliation guidance:
--   1. Choose one canonical resource per duplicate group (usually the oldest or
--      the row with the most user data).
--   2. Preserve relationships before deleting anything: move/copy tags and
--      collections to the canonical resource (for example with
--      insert ... on conflict do nothing, then delete the duplicate link rows),
--      and merge notes, highlights, status or other user data as appropriate.
--   3. Delete only the redundant duplicate resource rows after their data and
--      links have been reconciled. Do not delete resources blindly.
--   4. Rerun this migration. No existing row is modified automatically.
--
-- Safe to re-run: the preflight passes once no duplicate groups remain and
-- create unique index if not exists is idempotent.
-- ---------------------------------------------------------------------------

do $$
declare
  v_group_count integer;
  v_row_count integer;
begin
  select count(*), coalesce(sum(v.cnt), 0)
    into v_group_count, v_row_count
  from (
    select count(*)::integer as cnt
      from public.resources r
     where r.normalized_url is not null
     group by r.user_id, r.normalized_url
    having count(*) > 1
  ) v;

  if v_group_count > 0 then
    raise exception using
      errcode = '23505',
      message = format(
        'Cannot create unique resource URL index: %s duplicate normalized URL group(s) across %s resource row(s) exist.',
        v_group_count,
        v_row_count
      ),
      detail = 'No resources or links were modified. Duplicate rows must be reconciled manually before rerunning this migration.',
      hint = 'Use the diagnostic query in this migration file, preserve and relink tags/collections and other user data, remove redundant duplicates, then rerun this migration.';
  end if;
end;
$$;

create unique index if not exists resources_user_normalized_url_uidx
  on public.resources (user_id, normalized_url)
  where normalized_url is not null;

comment on index public.resources_user_normalized_url_uidx is
  'Prevents concurrent duplicate saves for the same user and normalized URL; rows with a null normalized_url are not constrained.';
