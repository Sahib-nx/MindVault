-- MindVault Phase 5 — attempts-constraint guard tests (pgTAP)
-- Run with: npm run test:db   (needs the local Supabase stack: `supabase start`)
-- These tests run inside one transaction and roll back all changes.
--
-- The guard must accept the intended expression regardless of parentheses,
-- whitespace, casts, NOT VALID/NO INHERIT or operand order; add the
-- constraint only when it is missing; and reject genuinely different
-- expressions without dropping or replacing them.
--
-- The constraint is temporarily removed inside this transaction to exercise
-- the creation branch; the final rollback restores the original state.

begin;

create extension if not exists pgtap with schema extensions;

set local search_path = public, extensions;

select plan(13);

-- 1-4: intended and equivalent definitions are accepted ----------------------
select ok(
  private.is_attempts_limit_constraint('CHECK ((attempts <= max_attempts))'),
  'accepts the reported CHECK ((attempts <= max_attempts)) definition'
);

select ok(
  private.is_attempts_limit_constraint('CHECK ((max_attempts >= attempts))'),
  'accepts the equivalent reversed operand order'
);

select ok(
  private.is_attempts_limit_constraint(
    'CHECK (((attempts)::integer <= (max_attempts)::integer))'
  ),
  'accepts parentheses and casts'
);

select ok(
  private.is_attempts_limit_constraint('CHECK ((attempts <= max_attempts)) NOT VALID'),
  'accepts NOT VALID formatting'
);

-- 5-9: genuinely different definitions are rejected --------------------------
select ok(
  not private.is_attempts_limit_constraint('CHECK ((attempts < max_attempts))'),
  'rejects a strict comparison'
);

select ok(
  not private.is_attempts_limit_constraint('CHECK ((attempts >= max_attempts))'),
  'rejects the opposite inequality'
);

select ok(
  not private.is_attempts_limit_constraint('CHECK ((max_attempts <= attempts))'),
  'rejects the reversed inequality'
);

select ok(
  not private.is_attempts_limit_constraint('CHECK ((attempts = max_attempts))'),
  'rejects equality'
);

select ok(
  not private.is_attempts_limit_constraint('CHECK ((attempts <= max_attempts) AND true)'),
  'rejects a compound expression'
);

-- 10: the intended constraint is installed on the real table -----------------
select is(
  (
    select count(*)::int
    from pg_catalog.pg_constraint c
    where c.conrelid = 'public.embedding_jobs'::regclass
      and c.conname = 'embedding_jobs_attempts_check'
      and private.is_attempts_limit_constraint(pg_catalog.pg_get_constraintdef(c.oid))
  ),
  1,
  'embedding_jobs has exactly one intended attempts constraint'
);

-- 11: a missing constraint is created when the migration runs again ----------
alter table public.embedding_jobs drop constraint embedding_jobs_attempts_check;

\ir ../migrations/20261222012000_phase5_search_embeddings.sql

select is(
  (
    select count(*)::int
    from pg_catalog.pg_constraint c
    where c.conrelid = 'public.embedding_jobs'::regclass
      and c.conname = 'embedding_jobs_attempts_check'
      and private.is_attempts_limit_constraint(pg_catalog.pg_get_constraintdef(c.oid))
  ),
  1,
  'a missing attempts constraint is created on rerun'
);

-- 12: running again with the constraint present is idempotent ----------------
\ir ../migrations/20261222012000_phase5_search_embeddings.sql

select is(
  (
    select count(*)::int
    from pg_catalog.pg_constraint c
    where c.conrelid = 'public.embedding_jobs'::regclass
      and c.conname = 'embedding_jobs_attempts_check'
  ),
  1,
  're-running the migration does not duplicate the attempts constraint'
);

-- 13: the three Phase 5 tables are not duplicated ----------------------------
select is(
  (
    select count(*)::int
    from pg_catalog.pg_class c
    join pg_catalog.pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relname in ('resource_search_index', 'resource_embeddings', 'embedding_jobs')
  ),
  3,
  're-running the migration keeps exactly the three Phase 5 tables'
);

select * from finish();

rollback;
