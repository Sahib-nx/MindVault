# MindVault — Implementation Plan

Eleven planned feature phases from foundation to a production-ready AI-powered library. Each phase ends in a working, verified state.

| Phase | Name                                                        | Status                                                 |
| ----- | ----------------------------------------------------------- | ------------------------------------------------------ |
| 1     | Project foundation, design system and application shell     | ✅ **Complete**                                        |
| 2     | Database, authentication and security foundation            | ✅ **Complete**                                        |
| 3     | Core bookmarking and resource management                    | ✅ **Complete (verified 2026-12-22)**                  |
| 4     | Secure BYOK AI provider integration (Gemini, NVIDIA)        | ✅ **Complete in code (2026-12-22; migration manual)** |
| 5     | Keyword, semantic and hybrid search (pgvector)              | ✅ **Complete (migration applied; user-verified)**     |
| 6     | Ask MindVault AI (RAG) + provider-linked embeddings         | ✅ **Complete in code (2026-12-22; migration manual)** |
| 7     | Productivity, knowledge management and library intelligence | ✅ **Complete in code (2026-12-22; migration manual)** |
| 8     | PWA, controlled resource sharing and hardening              | ✅ **Complete in code (2026-12-22; migration manual)** |
| 9     | Intelligent capture and autonomous AI organization          | ✅ **Complete in code (2026-12-23; migration manual)** |
| 10    | Mobile experience, usability and performance optimization   | ✅ **Complete in code (2026-12-23; no migration)**     |
| 11    | Intelligent rediscovery and personalized recommendations    | ✅ **Complete in code (2026-12-23; migration manual)** |
| Later | Polish, performance, accessibility audit and launch         | ⏳ Planned                                             |
| Later | Scheduled background infrastructure, sync and reliability   | ⏳ Planned                                             |

---

## Phase 1 — Project foundation, design system and application shell ✅

**Goal:** A polished, cohesive foundation that feels like a real product.

Delivered:

- Next.js + TypeScript strict + Tailwind 4 + shadcn-style primitives, ESLint, Prettier.
- Dark (default) and light themes with working theme controls.
- Application shell: collapsible sidebar, mobile bottom navigation and drawers, top bar with breadcrumb, global search and theme toggle.
- Overview dashboard, resource pages (All Resources, Recently Saved, Favorites, Unread / Unwatched, Currently Learning, Completed, Archive), Search page, Collections grid/detail/create dialog, Settings tabs, Ask MindVault UI.
- Reusable resource cards, demo data layer, local SVG thumbnails, documentation and `.env.example`.

## Phase 2 — Database, authentication and security foundation ✅

**Goal:** A secure backend foundation: real accounts, a versioned database schema, and database-enforced privacy.

Delivered:

- Supabase integration with modern keys: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`. No legacy `anon` / `service_role` variables.
- Separate browser, server and administrative Supabase clients (`src/lib/supabase/client.ts`, `server.ts`, `admin.ts`) plus a shared config validator. The admin client was isolated and unused by app code in Phase 2; Phase 4 uses it narrowly for the encrypted credential vault only.
- Next.js 16 proxy (`src/proxy.ts`) for session refresh and route protection, using `supabase.auth.getClaims()`.
- Version-controlled migrations in `supabase/migrations/`:
  - `20261222001112_initial_schema.sql` — `profiles`, `user_settings`, `collections`, `resources`, `tags`, `resource_collections`, `resource_tags`, indexes, constraints, updated-at triggers, new-user trigger, collection hierarchy trigger.
  - `20261222003000_rls_policies.sql` — RLS on all tables, ownership policies, join-table checks, explicit grants.
- Authentication pages: `/login`, `/signup`, `/forgot-password`, `/reset-password`, plus `/auth/callback` route handler for confirmation and recovery links.
- Auth features: email + password sign up, sign in, sign out, password reset request and completion, session persistence and refresh, protected routes, safe error messages, Zod validation on client and server.
- Authenticated shell: real user in top bar, sidebar and mobile drawers; Account settings with display name update and sign-out.
- Demo library (`mindvault.demo.library.v1`) kept working and documented; it is not synchronized with Supabase.
- Tests written: pgTAP RLS tests (`supabase/tests/rls_security_test.sql`, `npm run test:db`) and Node auth flow tests (`tests/auth-flows.test.mjs`, `npm run test:auth`).
- Documentation updated: README, PROJECT_CONTEXT, PROGRESS, `.env.example`.

Explicitly out of scope in Phase 2: real resource CRUD in Supabase, demo-to-database migration, URL metadata extraction, AI providers, embeddings, search changes, sharing, background jobs.

Known follow-ups after hand-off: apply migrations to the remote project, allow the app redirect URLs in the Supabase Dashboard, run the database and auth tests in an environment with a database, generate database types with `npm run db:types`.

## Phase 3 — Core bookmarking and resource management ✅ (verified 2026-12-22)

Delivered (per the approved Phase 3 prompt, which excludes URL metadata extraction):

- Supabase-backed resource, collection and tag persistence behind server queries and server actions. `LibraryProvider` now holds only UI state, the collections/tags lists and recent searches.
- Save workflow: required URL with `http`/`https` validation, optional title/description/type/collection/tags, readable fallback title, inferred platform and type, pending and error states.
- Per-user duplicate detection on `normalized_url`; the dialog offers to open or edit the existing resource.
- Resource detail page `/resources/[id]` with original URL and open action, description, type, collections, tags, favorite, status, saved and updated dates, edit dialog, archive/restore and delete with confirmation.
- Collections: create, edit name/description/parent, nested collections with database cycle protection, assign/remove resources, delete with confirmation (resources stay; children move to top level).
- Tags: create on demand, reuse existing user tags, lowercase normalization, case-insensitive duplicates blocked by the unique index, add/remove in the edit dialog.
- Library pages and `/search` connected to server-side filtered, sorted and paged queries (title/description/URL keyword search, type, collection, tag, favorite and status filters).
- Server-side 404 for unknown resource and collection ids.
- Browser demo library removed from authenticated views; old `mindvault.demo.library.v1` data is not read, merged or uploaded.
- Tests: URL/tag unit tests (run) and library database/security integration tests (written, need a dedicated test project).

Deferred from the original Phase 3 sketch to a later phase: automatic URL metadata extraction (title, description, image, favicon), thumbnail storage, and migrating old demo records into the database.

Verified 2026-12-22 (live signed-in): sign in/out, save and refresh persistence, edit details, create collection and assign resource, add/remove tags, favorite toggle, status change, archive/restore, delete, library/search/collection pages, mobile navigation present. No demo data written to `localStorage` while signed in. Cross-account reads blocked by RLS (integration tests). Checks: Prettier, ESLint, TypeScript, production build all pass; `node --test tests/` 19/20 pass (the password-reset test fails on Supabase hosted Auth because it blocks example/test domains for email sending).

## Phase 4 — Secure BYOK AI provider integration ✅ (complete in code, 2026-12-22)

The approved Phase 4 scope for this project is secure BYOK provider integration only. Ask MindVault chat, conversation history, streaming and citations are explicitly out of scope and remain planned for a later phase.

Delivered:

- Typed provider abstraction and registry in `src/lib/ai/` separating provider identity, model allowlist, credential storage/encryption, adapters, generic server-side text generation and normalized errors.
- Exact provider defaults:
  - Google Gemini: **Gemini 3.5 Flash-Lite** (`gemini-3.5-flash-lite`) through the official `@google/genai` SDK Interactions API, `thinking_level: "minimal"`, non-streaming, 15 s timeout.
  - NVIDIA Nemotron: **Nemotron 3.5 Lightning** (`nvidia/nemotron-3.5-lightning-30b-a3b`) through the fixed OpenAI-compatible endpoint `https://integrate.api.nvidia.com/v1/chat/completions`, `stream: false`, minimal thinking disabled for direct answers, 15 s `AbortController` timeout.
- AES-256-GCM encryption with `AI_CREDENTIALS_ENCRYPTION_KEY` (standard Base64 of 32 random bytes), unique 96-bit IV per encryption, 128-bit auth tag, AAD bound to user + provider, fail-closed parsing/decryption. Master key is server-only; plaintext keys are never returned, logged or stored.
- Migration `supabase/migrations/20261222010000_phase4_ai_credentials.sql`: `public.user_ai_credentials` with RLS enabled and no policies, all privileges revoked from `public`/`anon`/`authenticated`/`service_role`, only select/insert/update/delete granted to `service_role`; adds `user_settings.preferred_ai_model` without changing existing policies/grants.
- Narrow server-only credential vault (`credential-vault.ts` + `credential-service.ts`): admin client used only for the vault table, always filtered by the user id from verified `getClaims()`. Ordinary settings/library operations remain on the user-scoped RLS client.
- Settings → AI Providers (`ai-providers-panel.tsx`, `ai-actions.ts`, `ai-settings.ts`): independent save/update/remove/test for each provider, configured and validation badges, last successful test and last attempt timestamps, active provider/model selectors, key-page links and quota/billing disclaimer. Migration/encryption setup notices keep the page usable before setup.
- Connection tests contact the real provider with a minimal request. Failures update only metadata and never delete saved credentials. Strict Zod schemas, fixed endpoints, provider/model allowlist, timeouts, safe error normalization and basic in-memory rate limits.
- Generic server-side text generation (`generateTextForUser`) exists but is not wired to any UI; no AI enrichment on save or app-shell dependency.
- `.env.example` adds only `AI_CREDENTIALS_ENCRYPTION_KEY=`; Supabase variables unchanged; no provider API keys as environment variables.
- Tests: `tests/ai-unit.test.mjs` (35 unit tests covering encryption, registry, schemas, errors, mocked adapters including Gemini `store: false` on every request, admin client isolation and server-only vault import boundary, migration invariants, vault security, service core, rate limits, settings summary/preferences) and `tests/ai-flows.test.mjs` (2 integration tests for vault RLS/service-role and AI preferences, skipped without `TEST_SUPABASE_*`). `npm test` reports 57 tests: 41 pass, 0 fail, 16 skipped.
- Checks: Prettier, ESLint, TypeScript, production build and signed-out dev route checks pass.

Explicitly out of scope in Phase 4: Ask MindVault assistant chat/streaming/citations/history, summaries, tags/categorization, metadata extraction, embeddings/vector/semantic/hybrid/RAG, recommendations, background AI.

Manual follow-up after hand-off:

1. Apply `supabase/migrations/20261222010000_phase4_ai_credentials.sql` to the remote Supabase project (SQL Editor or `npm run db:push`). It has **not** been applied automatically.
2. Generate and add `AI_CREDENTIALS_ENCRYPTION_KEY` (32 random bytes, standard Base64) to the server environment and restart.
3. Save real Gemini/NVIDIA keys in Settings → AI Providers and run connection tests. Live provider tests were not executed in this workspace because no real keys are available.
4. Optionally run the integration tests against a dedicated test project with the Phase 4 migration applied (`TEST_SUPABASE_*`).

## Phase 5 — Keyword, semantic and hybrid search ✅ (complete in code, 2026-12-22)

Delivered:

- Dedicated embedding layer in `src/lib/embeddings/`, independent of the Phase 4 text-generation registry. Verified contract: `google_gemini` / `gemini-embedding-001` / version `1` / 768 dimensions, `RETRIEVAL_DOCUMENT` for resources and `RETRIEVAL_QUERY` for queries, cosine distance `<=>` with an HNSW cosine index, `models.embedContent` through `@google/genai`. Only stored metadata (title, description, type, platform, original URL, tag names, collection names; 6000-character cap) is embedded; external pages are never fetched or scraped.
- Phase 5 reuses the user's encrypted Google Gemini BYOK key from Phase 4; NVIDIA embeddings were added in Phase 6 after the hosted API reference was verified. Phase 4 generation providers, models and settings are unchanged.
- Migration `supabase/migrations/20261222012000_phase5_search_embeddings.sql` (not applied remotely): pgvector in `extensions`, trigger-maintained weighted `resource_search_index` with GIN index, `resource_embeddings` (one current vector per resource/provider/model/version with status and content hash, HNSW index), durable `embedding_jobs` (unique per resource/model/version, bounded attempts, lock tokens, stale-lock recovery, safe error codes), backfill for existing resources without provider calls, and security-definer search/status/worker RPCs with `search_path = ''` and least-privilege grants. The three new tables have RLS enabled, no policies and no API grants (including `service_role`).
- Background embedding pipeline: triggers queue durable jobs on metadata/tag/collection changes; Next.js `after()` runs a best-effort worker after save/update/key-save responses; saves never await embeddings. Workers claim bounded batches with `FOR UPDATE SKIP LOCKED` scoped to the verified user, fence completion by lock token and content hash, re-queue changed content, retry transient failures with backoff, recover stale locks and fail credential/config/request errors safely. Identical content hashes skip re-embedding; favorite/status/archive edits do not re-embed. Jobs remain queued without a Gemini key or server encryption key. Manual Process pending / Retry failed actions exist in `/search` and Settings.
- Keyword search: PostgreSQL full-text search over title/tags (A), collections (B), description (C), URL/type/platform (D), safe tokenization/prefix matching, `ts_rank_cd`, all filters (type, collection, tag, favorite, status, saved dates, sort) and deterministic pagination.
- Semantic search: cosine similarity over the caller's ready embeddings for the active provider/model/version with the same filters/sort; only ids/scores/counts leave Postgres and resources hydrate through the RLS client in one query. Query embeddings use a bounded in-memory cache keyed by a SHA-256 hash including the verified user id, and a 60/min per-user rate limit.
- Hybrid search: reciprocal rank fusion (`k = 60`) over bounded top-100 keyword and semantic candidates, deduplicated by resource id with deterministic tie-breakers; degrades to keyword-only ranking without a query embedding.
- Graceful degradation: semantic/hybrid fall back to keyword with a safe notice when the migration, encryption, Gemini key, ready embeddings or query embedding call is unavailable; keyword falls back to the Phase 3 RLS query when Phase 5 RPCs are missing. Keyword mode makes no embedding call; empty queries make no search/provider call.
- `/search` UI upgraded in the existing design language: explicit Keyword/Semantic/Hybrid selector, embedding contract/status strip, filters (type, collection, tag, status, sort, saved-from/to, favorites), grid/list, Enter + 350 ms debounce + clear, loading/empty/error/result-count states, Load more pagination, recent searches/tag suggestions, canonical URL sync with back/forward support, stale-parameter sanitization and mode persistence via `localStorage` + `mindvault_search_mode` cookie. Settings adds an **Embedding status** card with contract details, key/encryption readiness, counts, notices and process/retry actions.
- Security: identity from verified `getClaims()`/`auth.uid()`; authenticated-only search/status RPCs return no vectors/text/job payloads; service-role-only worker RPCs are called only by the narrow server-only embedding job client; strict Zod schemas, safe errors and no key/vector exposure. The admin client is imported only by `credential-service.ts` and `embedding-job-client.ts`.
- Tests: `tests/phase5-unit.test.mjs` (30 unit/static tests, no network/database/keys), `supabase/tests/phase5_attempts_guard_test.sql` (pgTAP guard accept/reject and migration-rerun tests, needs Docker) and `tests/search-flows.test.mjs` (3 database/security integration tests, skipped without `TEST_SUPABASE_*` and a dedicated test project with all migrations through Phase 5 applied, including pgvector). Local `npm test`: 90 tests, 71 pass, 0 fail, 19 skipped; the skipped tests were not executed here and are not claimed as passed.
- Checks: Prettier, ESLint, TypeScript, tests and production build pass.

Deferred from the original Phase 5 sketch: extracted page content (not scraped; only stored metadata is embedded), relevance explanations/highlighted snippets/result grouping, and search analytics.

Manual follow-up after hand-off:

1. Apply `supabase/migrations/20261222010000_phase4_ai_credentials.sql` and then `supabase/migrations/20261222012000_phase5_search_embeddings.sql` to the remote Supabase project (SQL Editor or `npm run db:push`). Neither has been applied automatically. Phase 5 installs pgvector in `extensions`; enable `vector` from Database → Extensions first if your project restricts extensions.
2. Set `AI_CREDENTIALS_ENCRYPTION_KEY` in the server environment and restart.
3. Save a real Google Gemini key in Settings → AI Providers, then use **Process pending** in Settings or `/search` (or trigger a resource save) and verify embedding status and semantic/hybrid search. Live embedding calls were not executed in this workspace because no real key/encryption configuration is available.
4. Optionally run integration tests against a separate dedicated Supabase test project with all migrations through Phase 5 applied and `TEST_SUPABASE_*` set.

## Phase 6 — Ask MindVault AI (RAG) + provider-linked embeddings ✅ (complete in code, 2026-12-22)

Delivered:

- Provider-linked embeddings: the active provider from Settings drives both answer generation and embeddings. `src/lib/embeddings/registry.ts` holds the two verified spaces; `loadActiveEmbeddingContext` is the single resolver used by status, query embeddings, search and Ask. No second selector, no cross-provider fallback.
- NVIDIA Nemotron 3.5 Embed 1B verified against the official hosted API reference: `POST https://integrate.api.nvidia.com/v1/embeddings`, hosted model id `nvidia/nemotron-3.5-embed-1b`, required `input_type` (`passage`/`query`), `dimensions` 128–2048 (requested at 768), `encoding_format`/`embedding_type` `float`, `truncate` `END`. The model card id `nvidia/Nemotron-3.5-Embed-1B-BF16` is the NIM name and is documented as such.
- New adapter `src/lib/embeddings/providers/nvidia.ts` with fixed endpoint, 15 s timeout, strict response/dimension validation and safe error mapping. Both adapters are registered in the embedding provider factory; the durable worker resolves the adapter and credential from each job's provider.
- Migration `supabase/migrations/20261222013000_phase6_ask_rag.sql` (not applied): provider checks widened to both providers, queue helpers accept both, `enqueue_my_embedding_jobs` queues the caller's resources for the active space, `ai_conversations`/`ai_messages` with RLS, owner-only policies, indexes and authenticated-only grants. Old vectors are preserved and excluded by provider/model/version filters.
- Provider switch re-queues re-embedding for the new space and schedules a worker batch; the old space stays until replacements are ready.
- Provider defaults and worker scope: the single active provider drives both answer and embedding generation. Gemini active resolves `gemini-3.5-flash-lite` + `gemini-embedding-001`; NVIDIA active resolves `nvidia/nemotron-3.5-lightning-30b-a3b` + `nvidia/nemotron-3.5-embed-1b`. Both spaces use 768 dimensions. A missing settings row or NULL provider means no active AI provider: the database queues no embedding job and the worker claims none; keyword search still works.
- Ask MindVault: `/ask` UI (history, new/rename/delete, bubbles, multiline composer, Stop, thinking state, suggestions, error/retry, provider banner, citations), `POST /api/ask` Node route handler, `src/lib/ask/` (types, schemas, RAG core, repository) and `src/features/ask/` (service, actions, view). Retrieval reuses Phase 5 hybrid search; the prompt treats sources as untrusted data, forbids outside claims and invented citations, and skips the model when nothing is retrieved.
- Tests: `tests/phase6-unit.test.mjs` (21 unit/static tests) and `tests/ask-flows.test.mjs` (2 integration tests, skipped without `TEST_SUPABASE_*`). Phase 5 expectations updated for provider-linked resolution.
- Checks: Prettier, ESLint, TypeScript, `npm test` (112 tests: 91 pass, 0 fail, 21 skipped) and production build pass.

Known limitation: generation is non-streaming; Stop aborts the request. Live Ask answers and provider-switch re-embedding were not run because the Phase 6 migration is not applied remotely.

## Organization: collections, tags and smart views (planned, later phase)

- Nested collections in the UI (`parent_collection_id` already in the schema) with drag-and-drop ordering.
- Tag management, rename and merge.
- Smart views/rules ("unread older than 30 days", "videos about Python").
- Bulk actions: move, tag, archive, delete.
- Progress tracking for videos/PDFs; notes per resource.
- Connect `user_settings.theme` to the UI (AI provider/model preferences are already synced in Phase 4).

## Phase 7 — Productivity, knowledge management and personal library intelligence ✅ (complete in code, 2026-12-22)

Delivered:

- Personal notes (`/notes`, `src/features/notes/`): standalone or resource/collection-linked notes, Markdown subset editor with autosave, optimistic concurrency, tags, pin, sort, debounced server search and paging. Notes survive resource deletion (`on delete set null`).
- Highlights (`/highlights`): excerpt, annotation, colour, tags, tag filter, search, copy, edit, delete, resource link. Users provide the text; no page positions are invented and no page is scraped.
- Reminders (`/reminders`): timezone-aware scheduling, upcoming/overdue/completed buckets, complete/reopen/edit/delete. In-app only — no email or push delivery exists.
- Rediscovery (`/rediscover`): deterministic daily rotation over older, unopened resources; archived rows excluded; views recorded only by a genuine detail view and throttled to 30 minutes.
- Recommendations: `recommend_related_resources` uses the active embedding space when ready, otherwise tags/collections/type; owner-scoped, no self-recommendation, no per-request embedding call.
- Knowledge connections on the resource detail page: notes, highlights, reminders and related resources.
- Export: `GET /api/export?format=json|csv`, RLS-scoped, paged with a 50,000-row cap, formula-injection-safe CSV, no credentials.
- Migration `supabase/migrations/20261222014000_phase7_knowledge_workspace.sql` (created, **not applied**) with RLS, owner policies, authenticated-only grants, indexes, FTS vectors and three helpers.
- Tests: `tests/phase7-unit.test.mjs` (27 tests). Checks: Prettier, ESLint, TypeScript, `npm test` (155 tests: 134 pass, 0 fail, 21 skipped) and production build pass.

Known limitation: the migration is not applied, so the Phase 7 UI, RPCs and export have not run against a live database. No import, sharing or notification delivery in this phase.

## Later — Sharing, exports and collaboration (planned)

- Per-resource read-only sharing links with optional expiry and revocation (delivered in Phase 8). Shared collections, share passwords, notifications and collaboration remain future work.
- Export library (JSON/Markdown/CSV) and import.
- Optional shared collections with collaborators (later in phase).
- Public profile/privacy settings.
- Account deletion flow (database cascade is already in place; the admin client is ready for it).

## Phase 8 — PWA, controlled resource sharing and hardening ✅ (complete in code, 2026-12-22)

Delivered:

- Installable PWA: `src/app/manifest.ts` (`/manifest.webmanifest`), real PNG icons in `public/icons/` (192, 512, maskable 512, Apple touch 180), root metadata/icons/`appleWebApp`, production-only service worker registration and update banner.
- Offline behaviour: `public/sw.js` caches only allowlisted static assets/placeholder thumbnails and `/offline` as the navigation fallback. `/api/`, `/auth/` and `/share/` are never intercepted; private data, tokens, credentials and API responses are never cached. The library, search, Ask, settings and sharing remain online-only.
- Install prompt: dismissible `beforeinstallprompt` banner shown only when the browser reports installation is available (hidden in standalone/iOS standalone mode), with no fabricated success state.
- Controlled read-only sharing: per-resource links from the resource detail panel and `/shares`, with Never/1/7/30-day expiry and revocation that never deletes the resource. Tokens are 32 random bytes (base64url); only the SHA-256 hash is stored, and the raw token is shown once. `/share/[token]` is a session-free dynamic public page showing only title, original URL, description, type and platform, with one generic unavailable state for invalid/expired/revoked/error links, rate limiting and `no-store`/`no-referrer`/`noindex` headers.
- Migration `supabase/migrations/20261222015000_phase8_sharing_hardening.sql` (created, **not applied**): `resource_shares` with composite cascade FK, owner-only RLS, no delete grant, column grants excluding `token_hash` and update limited to `revoked_at`; anonymous-only-through `SECURITY DEFINER` `get_shared_resource(text)` with `SET search_path = ''` returning only whitelisted public columns.
- Hardening: security headers/CSP baseline in `next.config.ts`; proxy makes `/offline`, `/share/*`, `/sw.js` and `/manifest.webmanifest` session-free; public share client uses only the publishable key with no cookies/session; bounded in-memory rate limiter.
- Performance: `getOverviewData()` uses head-only exact counts instead of five full list queries, preserving all filters.
- Tests: `tests/phase8-unit.test.mjs` (25 tests); `tests/phase8-flows.test.mjs` (2 live sharing/RLS/RPC tests, skipped without dedicated `TEST_SUPABASE_*`). Latest local `npm test`: 187 tests, 164 pass, 0 fail, 23 skipped (all skipped are live integration tests).
- No environment variables added in Phase 8.

Known limitations: the Phase 8 migration is not applied remotely, so live share creation/revocation and public RPC lookups have not run against a database. Offline support is a static shell fallback only (no offline library/search/Ask/mutations). Sharing is single-resource only (no collection/library sharing, passwords or notifications); share links are bearer links; the public rate limiter is per-process in-memory and needs shared storage in multi-instance deployments. Browser-level install/update/offline verification requires a production HTTPS/localhost build and was not run in this workspace. No remote migration or deployment was performed.

## Remaining later phase — Background jobs, sync and reliability

- Scheduled/external workers for durable jobs (on-demand embedding and enrichment jobs already exist from Phases 5 and 9, processed best-effort per request with bounded batches).
- Metadata refresh, link health checks, scheduled reminders/digests and unread nudges.
- Error tracking, audit logs, shared/distributed rate limiting, backup and recovery strategy.

## Phase 9 — Intelligent capture and autonomous AI organization ✅ (complete in code, 2026-12-23)

Delivered:

- **Capture:** PWA `share_target` (`GET /share-target`, params `title`/`text`/`url`) landing on the protected `/share-target` page with one-time auto-save via `scheduleShareTargetAutoSave` (started flag set only when the timer fires, so React StrictMode's setup → cleanup → setup lifecycle reschedules instead of cancelling the only attempt, callback identity changes cannot cancel it, cleanup clears pending timers and a started attempt cannot submit twice), leftover-text description, duplicate handling, missing-link and error-with-retry states. Quick save adds a **Paste link** button, clipboard `onPaste` URL extraction and `captureSource` values `manual | quick_save | share_target | paste`; type defaults to `auto`.
- **Safe extraction:** pure `src/lib/capture/extract-core.ts` + `server-only` `src/lib/capture/extractor.ts` using pinned-DNS `node:http`/`node:https`. Blocks non-http(s), credentials, non-80/443 ports, internal/metadata hostnames and private/loopback/link-local/CGNAT/documentation/multicast/reserved IPv4/IPv6 (including mapped/NAT64); requires all DNS results public; revalidates redirects (max 4); 8 s timeout, 1.5 MB cap; only HTML/XHTML/plain text; no script execution and no external credentials. YouTube, Instagram and WhatsApp are skipped by policy (`platform_limited`); PDF/video/archive/office/binary URLs are skipped (`unsupported_content_type`). Metadata/readable text extraction is dependency-free, entity-decoded, stripped of scripts/styles/nav/footer/iframes and bounded.
- **AI organization:** follows the active provider's verified answer model (`gemini-3.5-flash-lite` or `nvidia/nemotron-3.5-lightning-30b-a3b`) with no separate selector or fallback. Strict Zod output contract; untrusted-content prompt fencing; bounded batch (3) and output tokens (1200). Resources save immediately; an insert trigger queues enrichment or marks `waiting_for_ai` (`provider_missing`/`credential_missing`), and save/update/retry actions schedule best-effort `after()` worker batches (updates schedule enrichment alongside embeddings so a job requeued after an in-flight content change can be picked up). No page independently triggers enrichment processing.
- **Protection and quality:** five manual-edit lock flags prevent AI overwrites; `source = 'manual' | 'ai'` on `resource_tags`/`resource_collections` means AI refreshes only its own links and never deletes manual links; `updateResourceAction` reconciles links incrementally and locks all five fields. Case-insensitive tag reuse, max 2 new AI tags, 8 total tags, existing-collection preference, max one new collection and 50 collections per user; completion rechecks ownership, constraints, locks and content hash.
- **Durability and retries:** reuses `embedding_jobs` with `job_type = 'enrichment'`, the same unique key, lock tokens, 5-minute lock, `FOR UPDATE SKIP LOCKED`, bounded attempts, stale-lock recovery, provider-change handling and backoff (30 s × attempt, capped at 300 s). Failures preserve the resource and expose a retry action; saving/removing a key or switching provider calls `enqueue_my_enrichment_jobs` best-effort and schedules a batch. That RPC requeues unfinished resources, resources not successfully organized with the active provider, and resources completed under another provider; when the active provider lacks a credential it marks them `waiting_for_ai` (`credential_missing`) without a provider call. Resource detail adds an **AI organization** card with AI summary, status labels, safe errors, retry/settings links and bounded polling (4 s, max 60 s).
- **Migration:** `supabase/migrations/20261222017000_phase9_intelligent_capture.sql` (created, **not applied**): new resource capture/extraction/enrichment columns and constraints, link `source` columns, `embedding_jobs.job_type`, helpers, trigger/backfill and least-privilege RPCs (service-role-only worker RPCs; authenticated-only enqueue/retry RPCs; all `SECURITY DEFINER` with `set search_path = ''`). `supabase/migrations/20261222018000_phase9_duplicate_resource_hardening.sql` (created, **not applied**): fails closed with a clear error and in-file diagnostic/manual-reconciliation guidance if duplicate `(user_id, normalized_url)` resource groups exist (never deletes or merges rows), otherwise creates a unique partial index `resources_user_normalized_url_uidx` on `resources (user_id, normalized_url) where normalized_url is not null`. `saveResourceAction` catches insert error `23505`, re-reads the authenticated user's existing row through the user-scoped query and returns the duplicate response.
- **Tests and checks:** `tests/phase9-unit.test.mjs` (31 tests) covers extraction/SSRF/DNS/limits/platform policy, HTML parsing, paste/share URL helpers, extractor static security, strict parser/prompt safety, worker core outcomes, capture/PWA/settings/detail/query wiring, update scheduling both workers, migration invariants and duplicate-resource hardening migration invariants. `tests/phase9-behavior.test.mjs` (5 tests, using Node module mocks) covers the StrictMode setup → cleanup → setup auto-save lifecycle, timer cleanup/replacement on callback identity changes, duplicate-submission protection, missing-URL no-op, `updateResourceAction` scheduling one embedding and one enrichment batch, and mocked concurrent duplicate saves where one inserts and the loser gets `23505`, re-reads its own user-scoped row and returns the duplicate response (the fake database enforces the unique index; not live PostgreSQL concurrency verification). `npm run format:check`, `npm run lint`, `npm run typecheck`, `npm test` (238 tests: 215 pass, 0 fail, 23 skipped) and `npm run build` (compiled successfully, 31 static pages generated, `/share-target` route present) pass.

Known limitations: the Phase 9 and duplicate-resource hardening migrations are not applied remotely, so live extraction, enrichment RPCs, AI organization, share-target auto-save and live PostgreSQL duplicate-race/unique-index behavior have not run against a database. Platform-restricted and binary content is skipped rather than scraped/downloaded; paywalled, script-rendered or authenticated pages may yield no useful text. Background processing is best-effort per request from actions and needs a scheduled/external worker for unattended queues; no page independently triggers enrichment. Browser-level PWA share-target verification needs a production HTTPS/localhost build. No remote migration, deployment, real provider call or external page fetch was performed.

## Phase 10 — Mobile experience, usability and performance ✅ (complete in code, 2026-12-23)

Delivered:

- Mobile-first shell: bottom bar with Home (Overview), Library (All Resources), Search, Ask and a More drawer whose active state follows secondary routes; safe-area padding, 44 px touch targets, truncated labels and a compact phone Quick save button in the top bar. Search is now a sidebar destination too.
- Viewport and CSS: `viewportFit: "cover"`, `interactiveWidget: "resizes-content"`, body `overflow-x: clip`, `touch-action: manipulation`, 16 px form controls below 640 px to stop iOS focus zoom, no scrollbar gutter on narrow screens, reduced-motion respected.
- Responsive polish across Overview, library cards, resource detail, collections, notes editor, highlights, reminders, Ask MindVault, Search (collapsible phone filters), Settings (wrapping tabs and real version badge), capture/share-target (unchanged logic) and dialogs; larger phone touch targets on icon actions; lazy thumbnails.
- Reliability: new `src/lib/client-request.ts` with `fetchWithTimeout`, `withTimeout`, timeout/abort classifiers; Ask 60 s, Highlights/Reminders 15 s, Search Load more 30 s; stale-response and unmount guards plus inline retry states in ResourceBrowser, Notes, Highlights and Reminders; remembered grid/list view; honest root error copy and a new `(app)` error boundary that keeps the shell usable. Both boundaries share `src/components/shared/error-state.tsx`.
- Quality pass: central navigation metadata and active-path helpers in `src/lib/site.ts`, shared `NavIcon`, hardened note autosave (stable references, timer cleanup, conflict/follow-up saves, unmount/delete invalidation), Ask abort/sequence handling, search load-more invalidation, reminders bucket ownership, resource-browser timeout/request sequencing and caught action errors across notes, highlights, reminders, collections, sharing, capture, settings, resource cards and auth forms.
- No migration, no environment variable, no dependency, no change to Supabase RLS, AI providers, encryption, search, capture or enrichment logic.
- Tests: `tests/phase10-unit.test.mjs` (22 tests) plus updated Phase 8 version expectations. `format:check`, `lint`, `typecheck`, `npm test` (260 tests: 237 pass, 0 fail, 23 skipped live integration tests) and `build` pass.

Limitations: no browser/real-device visual verification and no Core Web Vitals measurements were performed in this workspace; responsive checks are based on source review and unit/static tests. `withTimeout` stops waiting but cannot cancel the underlying server action.

## Phase 11 — Intelligent rediscovery and personalized recommendations ✅ (complete in code, 2026-12-23)

Delivered:

- **Sectioned rediscovery feed.** New `get_rediscovery_feed(p_section, p_limit, p_offset)` RPC returns bounded, owner-scoped sections: `forgotten` (not opened in 14 days; never-opened first, date-seeded md5 order), `recent_unexplored` (saved in the last 14 days and not opened), `continue_learning`, `important` (favourite or important) and `random` (date-seeded variety). Archived rows, dismissed feedback and resources revisited within 14 days are excluded in SQL. Limits are clamped to 1–24 for feed sections and 1–12 for load-more; offset is clamped to 0–200.
- **Dedupe and hydration.** `src/features/rediscover/ranking.ts` holds pure ranking/explanation/dedupe/pagination helpers. Cross-section duplicates stay only in the priority order `continue_learning` → `recent_unexplored` → `forgotten` → `important` → `random`; all returned ids are hydrated in one bounded `getResourcesByIds` call (up to 48). `appendUniqueRediscoveryItems` filters already-shown ids on load-more without mutating input.
- **Explainable personalized recommendations.** `getPersonalizedRecommendations` selects up to two real seeds (latest non-archived favourite, latest `learning` resource, then latest active save) and calls `recommend_related_resources` per seed with the active embedding space metadata when present. The pure scorer orders embeddings → shared collections (×3) → shared tags (×2 each) → same type (×1) → earlier SQL order; it drops self/archived/excluded/unrelated/duplicate candidates and clamps the limit to 1–12. Explanations are generated from real shared signals and the actual seed title. `getRelatedResources` uses the same core. No AI provider call is made; missing credentials or settings read failures fall back to shared metadata and the UI states when metadata fallback is used. Empty libraries/insufficient signals return no recommendations.
- **Persistent feedback without resource side effects.** New `public.resource_feedback` table (`dismissed_at`, `revisited_at`), owner-only RLS, composite cascade FK to `resources(id, user_id)`, check requiring a timestamp, indexes and `updated_at` trigger. `dismissRecommendationAction` and `markResourceRevisitedAction` validate UUIDs, derive identity from `getClaims()`, upsert only `resource_feedback` with `onConflict: "user_id,resource_id"`, map errors safely and revalidate the layout. They never modify/delete resources or write `resource_views`; genuine detail views remain recorded only by the Phase 7 throttled RPC. Both the feed and the replacement `recommend_related_resources` exclude dismissed/recently revisited resources.
- **UI.** `/rediscover` shows sectioned cards with reason badges, open/favourite/remind/learning/completed actions, **Revisited** and **Dismiss**, on-demand related resources with explanations, per-section load-more and independent feed/recommendation error states (`Promise.allSettled`). Load-more and related-resource requests use `withTimeout`, request-sequence/unmount guards and disabled loading states. Missing Phase 11 storage falls back to the Phase 7 `rediscover_resources` forgotten list where available and shows an honest setup notice; generic failures show retry states. Overview adds a failure-tolerant rediscovery/recommendations preview with a link to `/rediscover`. The resource knowledge area shows related-resource explanation sentences.
- **Migration and security.** `supabase/migrations/20261223000000_phase11_intelligent_rediscovery.sql` (created, **not applied**): `resource_feedback` table/RLS/grants/indexes, `get_rediscovery_feed` (`SECURITY DEFINER`, `set search_path = ''`, `auth.uid()` ownership, bounded) and replaced `recommend_related_resources` with the same signature filtering feedback in both paths. Execute is revoked from all roles and granted to `authenticated` only; old migrations are untouched and no destructive statements or `resources` updates exist.
- **Compatibility and scope.** Phase 7/10 behavior, navigation, `ErrorState`, request helpers and RLS boundaries are preserved. No new provider, dependency or environment variable was added. Version is `0.11.0` / `Phase 11 - Intelligent rediscovery and personalized recommendations`.
- **Tests and checks.** `tests/phase11-unit.test.mjs` (19 tests) and `tests/phase11-behavior.test.mjs` (5 tests) cover ranking/explanation/relevance, duplicate suppression, dismissed/archived/excluded handling, empty library, insufficient activity, missing credentials, AI/storage failures, pagination and bounds, cancellation/stale-response wiring, dashboard integration, mocked feedback/load-more/related-resource actions, server-boundary/provider-call/secret checks and migration invariants. `npm run format:check`, `npm run lint`, `npm run typecheck`, `npm test` (284 tests: 261 pass, 0 fail, 23 skipped live integration tests) and `npm run build` pass.

Limitations: the Phase 11 migration is not applied remotely, so live RLS/composite-FK/feedback filtering/section queries/pagination have not run against PostgreSQL. Browser-level `/rediscover` and Overview verification was not performed. Recommendations reuse existing metadata or ready active-provider embeddings only and never generate embeddings or call an AI provider; libraries without embeddings or shared metadata get no recommendations. The Phase 7 fallback (before Phase 11 is applied) shows only the forgotten list without feedback filtering.

## Later — Polish, performance, accessibility audit and launch (planned)

- Performance budgets, image optimization, code splitting, Lighthouse checks.
- Full accessibility audit (WCAG 2.2 AA), screen-reader and keyboard pass.
- End-to-end tests for critical flows; monitoring and analytics.
- Marketing site or landing page, onboarding, launch checklist.
