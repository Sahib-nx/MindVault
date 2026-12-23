-- MindVault Phase 4 — Secure BYOK AI credential vault
-- ---------------------------------------------------------------------------
-- Adds:
-- - public.user_ai_credentials: one encrypted API key per user and provider.
-- - public.user_settings.preferred_ai_model: selected model for the active
--   provider (plain preference, never key material).
--
-- Security model
-- - API keys are encrypted in the application server with AES-256-GCM before
--   they reach Postgres. The master key (AI_CREDENTIALS_ENCRYPTION_KEY) lives
--   only in the server environment and is never stored in Supabase or sent to
--   the browser.
-- - RLS is enabled and there are NO policies for anon or authenticated. Both
--   roles lose all table privileges. Only the server-only service role
--   (used by the narrow credential vault module) can read or write rows.
-- - Every vault query is still filtered by the user id verified from
--   supabase.auth.getClaims() in application code.
-- - Deleting a user cascades to their credential rows.
-- ---------------------------------------------------------------------------

create table public.user_ai_credentials (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  provider text not null check (provider in ('google_gemini', 'nvidia_nemotron')),
  encrypted_api_key text not null check (char_length(encrypted_api_key) between 1 and 16384),
  iv text not null check (char_length(iv) between 1 and 64),
  auth_tag text not null check (char_length(auth_tag) between 1 and 64),
  encryption_version smallint not null default 1 check (encryption_version >= 1),
  validation_status text check (
    validation_status is null
    or validation_status in (
      'connected',
      'invalid_api_key',
      'insufficient_permissions',
      'model_unavailable',
      'rate_limited',
      'provider_unavailable',
      'timeout',
      'malformed_response',
      'invalid_request',
      'unknown_error'
    )
  ),
  last_tested_at timestamptz,
  last_validated_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint user_ai_credentials_user_provider_key unique (user_id, provider)
);

comment on table public.user_ai_credentials is
  'Encrypted per-user BYOK AI provider credentials. Server-only vault: no anon or authenticated access.';
comment on column public.user_ai_credentials.encrypted_api_key is
  'Base64 AES-256-GCM ciphertext. Plaintext API keys are never stored.';
comment on column public.user_ai_credentials.iv is
  'Base64 96-bit initialization vector. A fresh random IV is used for every encryption.';
comment on column public.user_ai_credentials.auth_tag is
  'Base64 128-bit GCM authentication tag.';
comment on column public.user_ai_credentials.last_validated_at is
  'Timestamp of the most recent successful provider connection test.';

create index user_ai_credentials_user_id_idx on public.user_ai_credentials (user_id);

create trigger user_ai_credentials_set_updated_at
  before update on public.user_ai_credentials
  for each row execute function private.set_updated_at();

-- Lock the table down completely for API roles. The service role bypasses RLS
-- and is used only by the server-side credential vault.
alter table public.user_ai_credentials enable row level security;

revoke all on table public.user_ai_credentials from public, anon, authenticated, service_role;
grant select, insert, update, delete on table public.user_ai_credentials to service_role;

-- No policies are created on purpose: anon and authenticated have no grants
-- and no policy can ever match them. The service role does not need a policy
-- because it bypasses RLS.

-- Preferred model for the active AI provider. Key material is never stored in
-- user_settings.
alter table public.user_settings
  add column preferred_ai_model text check (
    preferred_ai_model is null
    or char_length(preferred_ai_model) <= 120
  );

comment on table public.user_settings is
  'Per-user preferences. Provider API keys are stored only (encrypted) in the server-only public.user_ai_credentials vault.';
comment on column public.user_settings.preferred_ai_model is
  'Selected model id for the preferred AI provider. Never key material.';
