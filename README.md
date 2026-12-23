# MindVault

**Save anything once. Find it whenever you need it.**

MindVault is a personal knowledge library and intelligent bookmarking application. You save useful resources from across the internet — YouTube videos, Instagram reels, websites, WhatsApp-shared links, PDFs, books and other learning material — then find them again when you need them.

This repository contains **Phase 1** (foundation, design system, application shell), **Phase 2** (Supabase schema, Row Level Security and authentication), **Phase 3** (real resource, collection and tag management in Supabase), **Phase 4** (secure BYOK AI provider integration for Google Gemini and NVIDIA Nemotron), **Phase 5** (production keyword, semantic and hybrid search with pgvector, durable embedding jobs and an upgraded `/search` experience), **Phase 6** (Ask MindVault RAG with citations and conversation history, plus embeddings that follow the active AI provider), **Phase 7** (personal notes, highlights, reminders, rediscovery, library recommendations, knowledge connections and JSON/CSV export), **Phase 8** (installable PWA with an honest offline fallback, controlled read-only sharing of individual resources, and security/performance hardening) **Phase 9** (intelligent capture through a PWA share target and quick-save/paste flow, safe server-side metadata extraction, and durable autonomous AI organization with manual-edit protection and retries), **Phase 10** (mobile-first shell and navigation, responsive usability polish, bounded client requests, stale-response protection and clear recovery states) and **Phase 11** (intelligent rediscovery sections, explainable personalized recommendations, persistent dismiss/revisited feedback and on-demand related resources).

## Current status

| Area                                                                          | Status                                                                                                                                         |
| ----------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| Application shell (sidebar, mobile nav, top bar)                              | Done                                                                                                                                           |
| Mobile navigation, responsive polish and recovery states (Phase 10)           | Done in code; no migration, no new environment variable, no new dependency                                                                     |
| Intelligent rediscovery and personalized recommendations (Phase 11)           | Done in code; Phase 11 migration pending manual apply; no new environment variable or dependency                                               |
| Design system and UI primitives                                               | Done                                                                                                                                           |
| Supabase schema, migrations and RLS policies                                  | Done through Phase 11; Phase 6, 7, 8, corrective hardening, Phase 9, duplicate-resource hardening and Phase 11 migrations pending manual apply |
| Supabase Auth (sign up, sign in, sign out, password reset, protected routes)  | Done                                                                                                                                           |
| Resources: save, duplicate check, detail, edit, favorite, status, archive     | Done (Supabase)                                                                                                                                |
| Resource detail page (`/resources/[id]`)                                      | Done (server-side 404)                                                                                                                         |
| Collections: create, edit, nest, assign, delete with confirmation             | Done (Supabase)                                                                                                                                |
| Tags: create, reuse, case-insensitive duplicates, attach and remove           | Done (Supabase)                                                                                                                                |
| Library pages, filters, sort, pagination and keyword search                   | Done (server-side queries)                                                                                                                     |
| Browser demo library in authenticated views                                   | Removed (old key no longer used)                                                                                                               |
| Phase 3 live signed-in verification (save, edit, collections, tags, archive)  | Done (2026-12-22)                                                                                                                              |
| Secure BYOK AI providers (Gemini, NVIDIA Nemotron): keys, test, preferences   | Done in code; migration + live key tests pending setup                                                                                         |
| Keyword, semantic and hybrid search, embedding jobs, upgraded `/search` UI    | Done (migration applied; user-verified)                                                                                                        |
| Ask MindVault (RAG answers, citations, history, provider switch re-embed)     | Done in code; Phase 6 migration pending manual apply                                                                                           |
| Personal notes (CRUD, autosave, tags, pin, resource/collection links, search) | Done in code; Phase 7 migration pending manual apply                                                                                           |
| Highlights (excerpt, annotation, colour, tags, search, copy)                  | Done in code; Phase 7 migration pending manual apply                                                                                           |
| Reminders (upcoming, overdue, completed, timezone-aware)                      | Done in code; in-app only, no email or push delivery                                                                                           |
| Rediscovery (`/rediscover`), feedback and related-resource recommendations    | Done in code; Phase 7 and Phase 11 migrations pending manual apply                                                                             |
| Personal export (JSON with relationships, CSV with injection protection)      | Done in code via `GET /api/export?format=json\|csv`                                                                                            |
| PWA installability (`/manifest.webmanifest`, icons, production SW, update UI) | Done in code; offline fallback only, no private data cached                                                                                    |
| Controlled read-only resource sharing (`/shares`, `/share/[token]`)           | Done in code; Phase 8 migration pending manual apply                                                                                           |
| PWA share-target capture, quick save and paste-link capture                   | Done in code; `/share-target` requires a signed-in session                                                                                     |
| Safe server-side page extraction (metadata, bounded text, SSRF protections)   | Done in code; restricted platforms and binary content skipped by policy                                                                        |
| Autonomous AI organization (summary, metadata, tags, collection)              | Done in code; follows active provider; manual edits locked and preserved                                                                       |
| Semantic / hybrid search                                                      | Implemented in Phase 5 (pgvector; embeddings follow the active provider)                                                                       |

See [PROGRESS.md](./PROGRESS.md) for the full checklist and [IMPLEMENTATION_PLAN.md](./IMPLEMENTATION_PLAN.md) for the roadmap.

## Technology stack

- **Framework:** Next.js 16 (App Router, `proxy.ts`) with React 19
- **Language:** TypeScript 6 in strict mode
- **Styling:** Tailwind CSS 4 with CSS-first theme tokens
- **Components:** shadcn/ui-style primitives built on Radix UI, plus Lucide React icons
- **Forms and validation:** React Hook Form 7 + Zod 4
- **Theme:** next-themes (dark by default, light and system supported)
- **Notifications:** Sonner
- **Backend:** Supabase (Postgres + Auth + pgvector) with `@supabase/ssr` and `@supabase/supabase-js`, Supabase CLI 3 for migrations
- **AI providers:** `@google/genai` 3.12 (official Google Gen AI SDK, Interactions API for text generation and `embedContent` for embeddings) and a fixed-endpoint OpenAI-compatible NVIDIA chat completions request
- **Embeddings and search:** provider-linked spaces — `gemini-embedding-001` or `nvidia/nemotron-3.5-embed-1b`, both at 768 dimensions — pgvector cosine distance (`<=>`), HNSW index, PostgreSQL full-text search (`tsvector`/`tsquery` + GIN), reciprocal rank fusion (RRF, k = 60)
- **AI credential encryption:** Node.js `crypto` with AES-256-GCM and a server-only master key
- **Tooling:** ESLint 9, Prettier 3 with Tailwind class sorting, Node test runner with `tsx`, pgTAP

## Installation

Requirements: Node.js 20.9 or newer and npm.

```bash
npm install
cp .env.example .env.local
```

Then fill the four variables in `.env.local` (see below).

## Environment variables

| Variable                               | Where to find it                                 | Notes                                                                                                                                                                           |
| -------------------------------------- | ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `NEXT_PUBLIC_SUPABASE_URL`             | Supabase Dashboard → Project Settings → Data API | Project URL, e.g. `https://<project-ref>.supabase.co`                                                                                                                           |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Supabase Dashboard → Project Settings → API Keys | Modern `sb_publishable_...` key. Safe for the browser.                                                                                                                          |
| `SUPABASE_SECRET_KEY`                  | Supabase Dashboard → Project Settings → API Keys | Modern `sb_secret_...` key. **Server only.** Bypasses RLS. Never add `NEXT_PUBLIC_`, never commit it, never paste it into chat or logs.                                         |
| `AI_CREDENTIALS_ENCRYPTION_KEY`        | Generate locally (see below)                     | **Server only.** Standard Base64 encoding of exactly 32 random bytes. Encrypts saved BYOK provider keys with AES-256-GCM. Never add `NEXT_PUBLIC_`, never store it in Supabase. |

Generate the encryption key without printing it into a file or chat:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
```

- MindVault uses only the modern Supabase publishable / secret keys. The legacy `anon` and `service_role` keys are not used.
- `SUPABASE_SECRET_KEY` is read only by `src/lib/supabase/admin.ts`. The admin client is used by three narrow server-only modules: the encrypted credential vault (`src/lib/ai/credential-service.ts`) for the `user_ai_credentials` table, the embedding job client (`src/lib/embeddings/embedding-job-client.ts`) for the service-role-only embedding worker RPCs, and the enrichment job client (`src/lib/enrichment/enrichment-job-client.ts`) for the service-role-only enrichment worker RPCs. None of these modules is reachable from the browser, and the embedding/job tables have no direct API grants. Ordinary search, settings, resource, collection and tag operations always use the user-scoped server client, so RLS applies.
- **Provider API keys are never environment variables.** Users enter their own Google Gemini or NVIDIA API keys in **Settings → AI Providers**. They are encrypted before storage, never returned to the browser, and never logged. There are no `GOOGLE_GEMINI_API_KEY`, `NVIDIA_API_KEY` or model/endpoint variables.
- `.env.local` is ignored by Git. If a variable is missing, the app shows a setup message instead of a crash. AI provider saving and testing stay disabled until `AI_CREDENTIALS_ENCRYPTION_KEY` is set and valid.
- **Phase 8 adds no environment variables.** PWA installation/offline caching and public `/share/[token]` pages use the existing `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` through a stateless publishable-key client (no cookies, no secret key). Production deployments must use HTTPS for service-worker registration and installability (browsers allow `localhost` for local testing). A reverse proxy/Vercel-style `X-Forwarded-For` header is used for the in-memory public share rate limit; configure your proxy to overwrite it.
- **Phase 9 adds no environment variables.** Safe extraction and AI organization reuse the existing Supabase variables and `AI_CREDENTIALS_ENCRYPTION_KEY`. AI organization is performed only when a provider is active and its key is saved; without that, resources are still saved and remain in `waiting_for_ai`.
- **Phase 10 adds no environment variables, no dependencies and no database migration.** It improves the existing shell, mobile navigation, responsive layouts, loading/error states and client request handling only.
- **Phase 11 adds no environment variables and no dependencies.** Rediscovery feedback persists in the new `public.resource_feedback` table (Phase 11 migration); recommendations and rediscovery reuse existing metadata and already-stored active-space embeddings and make no AI provider call.

## Supabase project setup

1. Create (or open) a project at [supabase.com](https://supabase.com).
2. Open **Project Settings → API Keys** and copy the project URL, the publishable key and the secret key into `.env.local`. Generate a server-only `AI_CREDENTIALS_ENCRYPTION_KEY` (32 random bytes, standard Base64) and add it to `.env.local` as well.
3. Apply the database migrations (see below). Authentication needs the `profiles` trigger, so apply the migrations before the first sign-up. **Settings → AI Providers** needs the Phase 4 migration; **semantic/hybrid search and embedding status** need the Phase 5 migration (including the `vector` extension in the `extensions` schema). Until Phase 5 is applied, the UI shows setup notices and keyword search falls back to the Phase 3 query.
4. Open **Authentication → URL Configuration**:
   - **Site URL:** `http://localhost:3000` for local development, or your production URL.
   - **Redirect URLs:** add `http://localhost:3000/auth/callback` and `http://127.0.0.1:3000/auth/callback` for local development. For production add `https://<your-domain>/auth/callback`.
5. Open **Authentication → Providers → Email** and make sure Email is enabled. Email confirmation is optional: if it is on, new users see a "check your email" screen; if it is off, they are signed in right after sign-up.
6. Keep the default email templates using `{{ .ConfirmationURL }}` so links go through `/auth/callback`.

## Database migrations

Migration files live in `supabase/migrations/` and are applied in filename order:

1. `20261222001112_initial_schema.sql` — tables, constraints, indexes and triggers.
2. `20261222003000_rls_policies.sql` — Row Level Security, policies and grants.
3. `20261222010000_phase4_ai_credentials.sql` — Phase 4: `user_ai_credentials` encrypted credential vault (RLS enabled, no anon/authenticated grants, service role only) and `user_settings.preferred_ai_model`.
4. `20261222012000_phase5_search_embeddings.sql` — Phase 5: pgvector extension, `resource_search_index` (full-text), `resource_embeddings`, `embedding_jobs`, trigger/backfill logic, and hardened search/worker/status RPCs.
5. `20261222013000_phase6_ask_rag.sql` — Phase 6: both providers allowed in the embedding tables, `enqueue_my_embedding_jobs`, and `ai_conversations`/`ai_messages` with RLS and owner-only policies.
6. `20261222014000_phase7_knowledge_workspace.sql` — Phase 7: notes, highlights, highlight tags, reminders, resource views, knowledge/recommendation/rediscovery RPCs and related triggers with RLS and least-privilege grants.
7. `20261222015000_phase8_sharing_hardening.sql` — Phase 8: `resource_shares` (hash-only share links, owner-only RLS, column-level grants) and the anonymous read-only `get_shared_resource(text)` RPC.
8. `20261222016000_corrective_hardening.sql` — corrective hardening after the Phase 8 audit (embedding queue content-hash guard, `ai_messages` composite ownership FK, provider/model pairing constraints, function revoke, schema-qualified vector operator).
9. `20261222017000_phase9_intelligent_capture.sql` — Phase 9: capture/extraction/enrichment state and manual-edit locks on `resources`, `source` (`manual`/`ai`) ownership on `resource_tags` and `resource_collections`, `job_type = 'enrichment'` on `embedding_jobs`, provider-scoped enrichment worker RPCs, authenticated enqueue/retry RPCs and an idempotent backfill.
10. `20261222018000_phase9_duplicate_resource_hardening.sql` — Phase 9 corrective hardening: preflight check that fails closed with clear manual-reconciliation guidance if duplicate `(user_id, normalized_url)` resource groups already exist, then a unique partial index on `resources (user_id, normalized_url)` for non-null normalized URLs. It never deletes or merges rows.
11. `20261223000000_phase11_intelligent_rediscovery.sql` — Phase 11: `public.resource_feedback` (owner-only RLS, dismiss/revisited timestamps, composite FK to `resources(id, user_id)`), the sectioned bounded `get_rediscovery_feed(text, integer, integer)` RPC, and an updated `recommend_related_resources` that excludes dismissed and recently revisited candidates.

Phase 3 did not need a new migration. The Phase 4 and Phase 5 migrations are applied remotely; the **Phase 6, Phase 7, Phase 8, corrective hardening, Phase 9, duplicate-resource hardening and Phase 11 migrations are not applied yet**; apply them in order (Phase 6 before Ask MindVault/provider switching, Phase 7 before notes/highlights/reminders/rediscovery/recommendations, Phase 8 before sharing, corrective hardening after Phase 8, Phase 9 before capture/AI organization, duplicate-resource hardening after Phase 9, and Phase 11 after duplicate-resource hardening for the sectioned rediscovery feed and feedback-aware recommendations). Phase 5 requires the `vector` extension; the migration installs it in the `extensions` schema (`create extension if not exists vector with schema extensions`). On hosted Supabase, the `extensions` schema already exists and the database owner can install pgvector; if your project restricts extensions, enable `vector` from **Database → Extensions** first.

### Apply migrations to the remote project

```bash
npx supabase login                                  # opens the browser once
npx supabase link --project-ref <your-project-ref>  # asks for the database password
npm run db:push                                     # applies pending migrations
npm run db:types                                    # optional: generate TypeScript types
```

Without the Supabase CLI, open the Dashboard **SQL Editor** and run any unapplied migration files **once each, in filename order**:

1. `20261222001112_initial_schema.sql` (already applied if Phases 1–3 work)
2. `20261222003000_rls_policies.sql` (already applied if Phases 1–3 work)
3. `20261222010000_phase4_ai_credentials.sql` (run this for Phase 4)
4. `20261222012000_phase5_search_embeddings.sql` (run this for Phase 5, after Phase 4)
5. `20261222013000_phase6_ask_rag.sql` (run this for Phase 6, after Phase 5)
6. `20261222014000_phase7_knowledge_workspace.sql` (run this for Phase 7, after Phase 6)
7. `20261222015000_phase8_sharing_hardening.sql` (run this for Phase 8, after Phase 7)
8. `20261222016000_corrective_hardening.sql` (corrective hardening; apply after Phase 8)
9. `20261222017000_phase9_intelligent_capture.sql` (run this for Phase 9, after corrective hardening)
10. `20261222018000_phase9_duplicate_resource_hardening.sql` (run after Phase 9; if it reports existing duplicate resources, reconcile them manually as documented in the file and rerun)
11. `20261223000000_phase11_intelligent_rediscovery.sql` (run after duplicate-resource hardening; enables persistent rediscovery feedback, the sectioned feed RPC and feedback-aware recommendations)

For each migration, paste the whole file into a new SQL Editor query, click **Run**, and confirm it succeeds. Phase 4 creates `public.user_ai_credentials`, adds `preferred_ai_model` to `public.user_settings`, and sets explicit grants. Phase 5 installs pgvector, creates the search index, embedding and job tables (all with RLS enabled and **no** API grants, including no grants to `service_role`), adds triggers that keep the search index and embedding jobs in sync, backfills existing resources, and creates the security-definer search/status/worker RPCs. Phase 6 widens the embedding provider checks to Gemini **and** NVIDIA, adds `enqueue_my_embedding_jobs` for provider switches, and creates `ai_conversations`/`ai_messages` with RLS, owner-only policies and authenticated-only grants. Phase 7 adds notes, highlights, reminders, rediscovery, recommendations and their triggers/RPCs. Phase 8 creates only `public.resource_shares` and `public.get_shared_resource(text)`; it does not edit or delete earlier tables/data. It revokes all table privileges before granting `authenticated` column-level access that excludes `token_hash`, allows updates only to `revoked_at`, and grants anonymous/public use of only the read-only RPC. The corrective hardening migration (applied after Phase 8) addresses audit findings: it makes `enqueue_my_embedding_jobs` compare `content_hash` before skipping a ready embedding, adds a composite ownership foreign key from `ai_messages` to `ai_conversations(id, user_id)`, adds provider/model pairing constraints to `ai_conversations` and `ai_messages`, explicitly revokes `private.is_attempts_limit_constraint(text)`, and uses the schema-qualified `operator(extensions.<=>)` in `recommend_related_resources`. Phase 9 adds capture/extraction/enrichment columns and manual-edit locks to `resources`, adds `source` (`manual`/`ai`) to `resource_tags` and `resource_collections`, extends the existing `embedding_jobs` table with `job_type = 'enrichment'` (reusing its lock/retry/unique-key model rather than adding a competing queue), adds service-role-only enrichment worker RPCs and authenticated enqueue/retry RPCs with fixed `search_path`, and backfills existing resources without making provider calls. All migrations are written to be re-runnable where safe and delete no existing data. The Phase 9 duplicate-resource hardening migration (`20261222018000_phase9_duplicate_resource_hardening.sql`) adds a unique partial index on `resources (user_id, normalized_url) where normalized_url is not null`; if existing duplicate groups are present it fails closed with a clear error and documented diagnostic/reconciliation guidance instead of deleting or merging user data. Phase 11 creates `public.resource_feedback` with a composite cascade FK to `resources(id, user_id)`, a check requiring a dismiss or revisit timestamp, owner-only RLS policies and authenticated-only table grants; it adds `get_rediscovery_feed` (`SECURITY DEFINER`, `set search_path = ''`, bounded limit 1–24 and offset 0–200, owner-scoped, excluding archived/dismissed/recently revisited rows) and replaces `recommend_related_resources` with the same signature to filter dismissed/recently revisited candidates in both the embedding and metadata paths. Both functions are executable by `authenticated` only. Do not edit an applied migration afterwards; add a new file instead.

> Remote migration status: no migration is applied automatically from this workspace. The Phase 4 and Phase 5 migrations are applied remotely (Phase 5 applied and verified by the user, 2026-12-22). The **Phase 6, Phase 7, Phase 8, corrective hardening, Phase 9, duplicate-resource hardening and Phase 11 migrations are still pending**; no remote migration or deployment was performed in Phases 9–11 or the corrective pass. After Phase 5, existing resources are queued for embedding; jobs run only when the user has a saved key for the active provider, the server encryption key is configured, and an action triggers the best-effort processor (or the user clicks **Process pending**). No embedding provider call happens during a migration. Until Phase 8 is applied, the share actions return a clear setup notice and `/shares`/resource share panels show empty states instead of crashing. Until Phase 9 is applied, saving a resource still works, but capture metadata/AI organization columns are unavailable and the AI organization card shows a setup-safe state instead of crashing. Until duplicate-resource hardening is applied, saving still works, but concurrent duplicate saves rely only on the existing non-atomic check. Until Phase 11 is applied, `/rediscover` falls back to the Phase 7 `rediscover_resources` helper (forgotten section only) and shows an honest setup notice for the sectioned feed and persistent dismiss/revisited feedback; related-resource recommendations still work through the Phase 7 RPC, just without feedback filtering.

### Local Supabase (needs Docker)

```bash
npm run db:start     # starts the local stack (API on :54321, database on :54322, Studio on :54323)
npm run db:reset     # re-applies migrations to the local database
npm run db:stop
```

### Database types

`npm run db:types` writes `src/lib/supabase/database.types.ts` from the linked project. The file is not committed yet. The app uses untyped Supabase clients until types are generated.

## Authentication

| Page               | Purpose                                                                      |
| ------------------ | ---------------------------------------------------------------------------- |
| `/login`           | Email + password sign in                                                     |
| `/signup`          | Create an account (display name, email, password)                            |
| `/forgot-password` | Request a password reset email                                               |
| `/reset-password`  | Choose a new password after opening the reset link                           |
| `/auth/callback`   | Route handler for confirmation and reset links (PKCE `code` or `token_hash`) |

- Sessions are stored in cookies by `@supabase/ssr`. `src/proxy.ts` refreshes them on every request and redirects signed-out visitors to `/login`.
- Every page in `src/app/(app)/` also checks the session on the server with `supabase.auth.getClaims()`.
- Sign out is in the top-bar account menu and in **Settings → Account**.
- Validation uses Zod on the client and again in the server action. Provider errors are mapped to short, safe messages.
- OAuth providers are not enabled. The structure is ready for Google sign-in later.

### Client separation

| File                         | Runs in                 | Key                                                         |
| ---------------------------- | ----------------------- | ----------------------------------------------------------- |
| `src/lib/supabase/client.ts` | Browser (`client-only`) | Publishable                                                 |
| `src/lib/supabase/server.ts` | Server (`server-only`)  | Publishable + user cookie                                   |
| `src/lib/supabase/admin.ts`  | Server (`server-only`)  | Secret (elevated, credential vault + embedding worker RPCs) |

`admin.ts` is imported only by `src/lib/ai/credential-service.ts` (for the `user_ai_credentials` vault), `src/lib/embeddings/embedding-job-client.ts` (for the service-role-only embedding worker RPCs) and `src/lib/enrichment/enrichment-job-client.ts` (for the service-role-only enrichment worker RPCs). It builds a fresh client from `SUPABASE_SECRET_KEY` with session persistence, automatic token refresh and URL session detection disabled, and with no user access token or inherited Authorization headers. The pure options helper lives in `src/lib/supabase/admin-client.ts` so unit tests can verify those isolation settings; `admin.ts` remains `server-only`. Every vault call receives a user id obtained from `supabase.auth.getClaims()` and filters by it. The embedding and enrichment worker clients only call their respective claim/complete/fail RPCs; they cannot read tables directly because `resource_search_index`, `resource_embeddings` and `embedding_jobs` have all privileges revoked from API roles, including `service_role`. Library, search and ordinary settings operations never use the admin client.

## Library and data access (Phase 3)

All authenticated library data lives in Supabase.

| File                                        | Role                                                                                                                                               |
| ------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/features/library/queries.ts`           | Server-only reads: filtered/paged resources, one resource, collections with counts, collection detail, tags, overview data. RLS applies.           |
| `src/features/library/actions.ts`           | Server actions for save, edit, favorite, status, archive/restore, delete, collections, tags and loading more results. Identity from `getClaims()`. |
| `src/features/library/schemas.ts`           | Zod validation shared by forms and server actions.                                                                                                 |
| `src/features/library/tag-utils.ts`         | Tag normalization and case-insensitive dedupe.                                                                                                     |
| `src/lib/url.ts`                            | URL validation (`http`/`https` only), normalization for duplicate checks, fallback title, platform and type inference.                             |
| `src/features/library/library-provider.tsx` | Client context for dialogs, the collections and tags lists from the layout, and recent searches in this browser (`mindvault.recent-searches.v1`).  |
| `src/components/ui/confirm-dialog.tsx`      | Accessible confirmation dialog for destructive actions.                                                                                            |

### How resource creation works

1. The user opens **Quick save** (or shares a link to the installed PWA, or pastes a link/sentence into Quick save) and enters a link. Only the link is required.
2. The form validates the URL in the browser and again in `saveResourceAction` on the server.
3. The URL is trimmed, kept as `original_url`, and normalized into `normalized_url` (lowercase host, default port removed, query and fragment kept). The capture source is recorded (`manual`, `quick_save`, `share_target` or `paste`).
4. The server checks the signed-in user's rows for a matching `normalized_url`. If a link exists, no duplicate is created and the dialog offers to open or edit the existing resource.
5. The row is inserted with the user id from `getClaims()`. The title falls back to a readable name made from the URL. Platform and type are inferred from the URL when not chosen. Fields the user supplied are marked with lock flags.
6. Collections (`resource_collections`) and tags (`resource_tags`, `tags`) are linked with `source = 'manual'`. Missing tags are created once; names are normalized to lowercase and reuse the unique `(user_id, lower(btrim(name)))` index.
7. A database trigger queues an enrichment job when the user has an active AI provider and saved credential; otherwise the resource is marked `waiting_for_ai` with `provider_missing` or `credential_missing`. The action schedules a best-effort background batch after the response, so saving never waits for extraction or AI.
8. The page refreshes from the server; the resource appears in the list without a full page reload.

### How resource editing works

- The detail page `/resources/[id]` shows title, original URL and an **Open original** action, description, type, collections, tags, favorite state, status, saved date and last updated date, plus an **AI organization** card with status, AI summary, error explanation and a retry action.
- **Edit** opens a dialog for title, description, type, status, favorite, collections (multi-select) and tags (add/remove).
- Favorite, archive/restore and delete have quick actions. Delete and collection delete ask for confirmation first.
- Saving the edit dialog sets all five manual-edit lock flags (`title_locked`, `description_locked`, `type_locked`, `tags_locked`, `collections_locked`) so background AI organization never overwrites the user's choices. Links are reconciled incrementally: only links the user removed from the submitted set are deleted; new links are inserted with `source = 'manual'`. AI-owned links are never silently promoted to manual and manual links are never deleted by AI.
- The database's composite foreign keys and RLS reject links to another user's rows.

### How collections work

- Collections are created with name, description, icon, colour and an optional parent (`parent_collection_id`). Nested collections are supported.
- A database trigger blocks self-parenting and cycles. The edit dialog hides the collection and its descendants from the parent list as an extra guard.
- Deleting a collection removes its links; its resources stay in the library, and its child collections move to the top level (`ON DELETE SET NULL`).

### How tags work

- Tag names are trimmed, outer spaces collapse, a leading `#` is removed and the name is stored in lowercase.
- Existing tags for the user are reused. The unique expression index blocks duplicate names that differ only by case or outer spaces, including races between requests.
- Tags can be added and removed in the resource edit dialog and used as a filter on library and search pages.

### Search and filters

- Library pages use server-side Supabase queries with filters on type, collection, tag, favorite, status, keyword (`title`, `description`, `original_url`) and sort (`newest`, `oldest`, `updated`, `title`). Lists load in pages with a **Load more** button (24 per page; Recently Saved uses 8).
- `/search` uses the Phase 5 keyword, semantic and hybrid search RPCs described below. Before the Phase 5 migration is applied, it degrades to the Phase 3 server query with a setup notice.

### Removed demo library

- The authenticated app no longer reads or writes the old browser demo key `mindvault.demo.library.v1`, and the Phase 1 demo seed files (`src/data/`) were removed.
- Existing browser data under the old key is left untouched. It is never uploaded or merged with real library rows.
- Only recent search history stays in this browser, under a separate key: `mindvault.recent-searches.v1`.

## Secure AI providers (Phase 4)

Phase 4 adds secure bring-your-own-key (BYOK) provider configuration. AI stays optional: Ask MindVault (Phase 6) calls a provider when you ask a question, and Phase 9's background organization runs only when a provider is active and a credential is saved. Page extraction and AI organization are asynchronous and never required for a save to succeed.

### Supported providers

| Provider        | Display name           | API model ID                            | Integration                                                                                        | API key page                                 |
| --------------- | ---------------------- | --------------------------------------- | -------------------------------------------------------------------------------------------------- | -------------------------------------------- |
| Google Gemini   | Gemini 3.5 Flash-Lite  | `gemini-3.5-flash-lite`                 | Official `@google/genai` SDK, Interactions API, `thinking_level: "minimal"`, non-streaming         | `https://aistudio.google.com/apikey`         |
| NVIDIA Nemotron | Nemotron 3.5 Lightning | `nvidia/nemotron-3.5-lightning-30b-a3b` | OpenAI-compatible JSON request to the fixed `https://integrate.api.nvidia.com/v1/chat/completions` | `https://build.nvidia.com/settings/api-keys` |

- Both providers are configured independently: each has its own encrypted credential row, save/update/remove controls, connection test and test status/timestamps.
- The provider/model allowlist lives in `src/lib/ai/registry.ts`. Client-supplied endpoints, user ids and unknown models are rejected by strict Zod schemas and the registry. Gemini and NVIDIA adapters validate the model against the registry before any network call.
- Connection tests send a minimal non-streaming prompt to the real provider (`Reply with the single word OK.`, 16 output tokens) using the saved key and selected/default model. A failed test updates only the status and last-tested timestamp; it never deletes the saved key.
- **Quota and billing:** MindVault does not provide or resell AI credits. Usage is billed by Google or NVIDIA under the user's own account and quota. The Settings panel states this.

### Credential encryption and storage

- `AI_CREDENTIALS_ENCRYPTION_KEY` must be standard Base64 encoding of exactly 32 random bytes. Missing, malformed or wrong-length keys fail closed: saving and testing are refused before any provider request.
- Keys are encrypted on the server with AES-256-GCM using a fresh random 96-bit IV for every encryption and a 128-bit authentication tag. Additional authenticated data binds ciphertext to `user_id` and `provider`, so a copied row cannot be decrypted for another user or provider. Decryption failures, tampering and unsupported versions fail closed.
- Ciphertext, IVs, auth tags and plaintext keys are never sent to the browser, returned by server actions or logged. The Settings UI and summary only include provider metadata, configured state, status and timestamps.
- Rows live in `public.user_ai_credentials` (one per `(user_id, provider)`) created by `20261222010000_phase4_ai_credentials.sql`. RLS is enabled with **no** policies; `anon` and `authenticated` have all table privileges revoked; only `service_role` has select/insert/update/delete. The narrow server-only vault (`src/lib/ai/credential-service.ts`) uses the admin client, always filtered by the verified `getClaims()` user id.
- The master key lives only in the server environment. It is never stored in Supabase or the browser. Saved provider keys are never environment variables.
- Active provider and selected model are plain preferences in `user_settings` (`preferred_ai_provider`, `preferred_ai_model`), written through the user-scoped RLS client. The Settings UI lets users choose either provider and the verified model for it.

### Server-side architecture

| File                                           | Role                                                                                                                                                                      |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/lib/ai/types.ts`                          | Shared client-safe provider ids, error codes, result and settings summary shapes.                                                                                         |
| `src/lib/ai/registry.ts`                       | Typed provider/model registry, defaults, allowlist validation.                                                                                                            |
| `src/lib/ai/encryption.ts`                     | Strict master-key parsing, AES-256-GCM encrypt/decrypt, AAD binding.                                                                                                      |
| `src/lib/ai/credential-vault.ts`               | Injectable vault logic: encrypt/save, metadata list, decrypt/load, remove, record test result, missing-storage detection.                                                 |
| `src/lib/ai/credential-service.ts`             | `server-only` wrapper around the admin client for the vault table only.                                                                                                   |
| `src/lib/ai/provider-interface.ts`             | Common typed adapter contract.                                                                                                                                            |
| `src/lib/ai/providers/gemini.ts`               | Google Gemini adapter using `@google/genai` with a 15 s timeout and normalized errors. `store: false` is forced in the shared request helper for every Interactions call. |
| `src/lib/ai/providers/nvidia.ts`               | NVIDIA Nemotron adapter with a fixed endpoint, `AbortController` 15 s timeout, `stream: false` and normalized errors.                                                     |
| `src/lib/ai/provider-factory.ts`               | Maps provider ids to adapters; rejects unknown providers.                                                                                                                 |
| `src/lib/ai/ai-service-core.ts`                | Connection test and generic server-side text generation logic with validation, rate limits and safe failure recording.                                                    |
| `src/lib/ai/ai-service.ts`                     | `server-only` entry points (`testProviderConnectionForUser`, `generateTextForUser`).                                                                                      |
| `src/lib/ai/errors.ts`                         | Normalized error codes, safe messages and HTTP/SDK error classification.                                                                                                  |
| `src/lib/ai/rate-limit.ts`                     | Basic in-memory per-instance rate limiter.                                                                                                                                |
| `src/lib/ai/schemas.ts`                        | Strict Zod input schemas for settings actions.                                                                                                                            |
| `src/lib/ai/settings-summary.ts`               | Pure safe summary builder and preferred-model resolution.                                                                                                                 |
| `src/features/settings/ai-settings.ts`         | Server-only safe summary loader with migration-missing fallback.                                                                                                          |
| `src/features/settings/ai-actions.ts`          | Server actions: save, remove, test key, set active provider/model.                                                                                                        |
| `src/features/settings/ai-providers-panel.tsx` | Client UI for provider cards, key forms, test/remove, active provider/model selectors and notices.                                                                        |

Generic server-side text generation (`generateTextForUser`) is used by Ask MindVault (Phase 6) and the background enrichment worker (Phase 9).

## Search, embeddings and hybrid ranking (Phase 5)

Phase 5 adds keyword, semantic and hybrid search on `/search`, a durable background embedding pipeline and embedding status in Settings. It does **not** connect Ask MindVault, scrape external pages or change the Phase 4 text-generation providers, models or settings.

### Embedding contract (independent from generation)

| Property          | Value                                                                                                                              |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| Provider          | `google_gemini` (Google Gemini)                                                                                                    |
| Model             | `gemini-embedding-001`                                                                                                             |
| Embedding version | `1`                                                                                                                                |
| Dimensions        | `768` (Matryoshka output dimensionality)                                                                                           |
| Task types        | `RETRIEVAL_DOCUMENT` for saved resources, `RETRIEVAL_QUERY` for search queries                                                     |
| Similarity        | Cosine distance via pgvector `<=>` (score = `1 - distance`), HNSW cosine index                                                     |
| SDK call          | `models.embedContent({ model, contents, config: { taskType, outputDimensionality } })`                                             |
| Credential        | The active provider's encrypted BYOK key from Phase 4 (Gemini in Phase 5; both providers from Phase 6)                             |
| Content embedded  | Stored metadata only: title, description, type, platform, original URL, tag names, collection names (truncated to 6000 characters) |

- Phase 5 shipped one verified embedding space (`google_gemini` / `gemini-embedding-001`). Phase 6 keeps that space and adds a second one (`nvidia_nemotron` / `nvidia/nemotron-3.5-embed-1b`), both at 768 dimensions. Embedding configuration lives in `src/lib/embeddings/config.ts`, `types.ts` and `registry.ts`; the embedding space always follows the single active provider selected in Settings → AI Providers.
- Both providers are registered for embeddings. With Gemini active, semantic search embeds queries with `gemini-embedding-001`; with NVIDIA active, it uses `nvidia/nemotron-3.5-embed-1b`. If the active provider has no saved key, no ready embeddings or encryption is unavailable, semantic and hybrid search degrade to keyword search with a safe notice. With no provider selected, keyword search still works and no embedding job is processed.
- The Gemini embedding adapter (`src/lib/embeddings/providers/gemini.ts`) validates 768 finite values, uses a 15 s timeout and maps errors to the shared safe `AIError` codes. It only calls `models.embedContent`; it never touches the Phase 4 Interactions API or generation defaults.
- MindVault never fetches, scrapes or sends external page content. Only metadata already stored in the user's library is embedded.

### Database migration and schema

`supabase/migrations/20261222012000_phase5_search_embeddings.sql` (not applied automatically) adds:

- `extensions.vector` via pgvector, with the extension installed in the `extensions` schema.
- `public.resource_search_index`: trigger-maintained `tsvector` per resource with weighted fields (title/tags A, collection names B, description C, URL/type/platform D) and a GIN index. Kept separate from `resources` so renaming a tag or collection refreshes the document without bumping `resources.updated_at`. Triggers cover resource insert/metadata updates, tag/collection link changes and tag/collection renames.
- `public.resource_embeddings`: one current row per `(resource_id, provider, model, embedding_version)` with `status` (`pending` / `ready` / `failed`), `vector(768)`, `dimensions`, a SHA-256 `content_hash`, `failure_code` and timestamps. A check constraint requires a vector only when status is `ready`. Indexed by owner/model/version/status and by an HNSW index on the embedding using `vector_cosine_ops`. Deleting a resource or user cascades to embeddings.
- `public.embedding_jobs`: durable jobs with one row per `(resource_id, provider, model, embedding_version)`, `status` (`queued` / `processing` / `completed` / `failed`), `attempts` / `max_attempts` (default 3), `available_at`, lock fields (`locked_at`, `locked_by`, `lock_token`, `lock_expires_at`), `last_error_code` and timestamps. Unique keys prevent duplicate jobs.
- A one-time backfill that creates search documents and queues embedding jobs for existing resources. It makes **no** provider calls.
- The migration is safe to re-run after a partial apply: tables/indexes are created only when missing, triggers are replaced, functions use `create or replace`, and `embedding_jobs_attempts_check` is added only when absent. When present, `private.is_attempts_limit_constraint` normalizes the actual expression (whitespace, parentheses, quoting, casts, qualification, `NOT VALID`/`NO INHERIT`) and accepts `attempts <= max_attempts` in either operand order; a genuinely different definition aborts the migration with a clear error instead of being dropped, replaced or trusted by name.

### Background embedding pipeline

- Saving or updating resource metadata, changing tags/collections, renaming tags/collections or saving a provider key triggers a best-effort Next.js `after()` call (`processEmbeddingJobsForUser`) after the response. Save/update server actions never await an embedding provider call, and the worker claims only jobs of the user's active provider.
- A trigger queues or refreshes one job per resource/model/version. If the content hash matches an existing ready embedding, no new job is created, so unrelated edits (favorite, status, archive) do not cause re-embedding. Concurrent or repeated triggers update the same unique job row instead of creating duplicates.
- Workers claim bounded batches (at most 10, default 5) atomically with `FOR UPDATE SKIP LOCKED`, scope claims to the verified user id, and use a 5-minute lock token. `complete_embedding_job` stores a vector only when the job still holds its lock and the content hash is unchanged; a stale worker receives `ignored`. If content changed while the provider call ran, the job is re-queued.
- Stale processing locks are recovered on the next claim: retried when attempts remain, otherwise marked `failed` with the safe code `stale_lock`. Retryable provider/network failures back off (30 s × attempt, capped at 300 s) up to `max_attempts`. Credential/config/request errors are non-retryable so semantic search degrades immediately.
- Failure codes are short, validated tokens (for example `rate_limited`, `timeout`, `invalid_api_key`, `malformed_response`, `stale_lock`). Raw provider errors, keys, query text and vectors are never stored in error fields or returned to the browser.
- If the user has no credential for the active provider or `AI_CREDENTIALS_ENCRYPTION_KEY` is not configured, the worker leaves jobs queued rather than failing them; they resume after a key is saved. When no provider is selected, the worker claims no jobs at all.
- `/search` and Settings expose **Process pending** and **Retry failed** actions (authenticated, Zod/rate-limited server actions). Saving a provider key re-queues that provider's failed jobs and schedules a background batch.

### Search modes and degradation

- **Keyword:** PostgreSQL full-text search over the `resource_search_index` GIN index. Queries are split into up to 10 alphanumeric tokens (200-character cap), each matched as a prefix (`token:*`) combined with AND. Punctuation, empty input, very long input and tsquery syntax characters are handled safely and never reach `to_tsquery` as raw syntax. Ranking uses `ts_rank_cd` with field weights; filters cover type, collection, tag, favorite, status, saved-from/saved-to UTC dates and sort (`relevance`, `newest`, `oldest`, `updated`, `title`). `status = "all"` means all active (non-archived) resources.
- **Semantic:** embeds the query with the active provider's key and task type (`RETRIEVAL_QUERY` for Gemini, `query` for NVIDIA) and ranks the user's ready embeddings for the active provider/model/version by cosine similarity, using the same filters and sort options. Only resource ids, scores and total counts leave Postgres; resource fields are hydrated with the caller's RLS client in one query.
- **Hybrid:** reciprocal rank fusion (RRF, `k = 60`) over the top 100 keyword and top 100 semantic candidates. Candidates are bounded before ranking, combined with a full outer join so a resource appearing in both lists is deduplicated and receives the sum of its reciprocal ranks, then ordered by RRF score with deterministic tie-breakers. If no query embedding is available, the SQL still returns keyword-only ranking.
- **Graceful degradation:** semantic and hybrid fall back to keyword search with a safe notice when the Phase 5 migration is missing, no provider is selected, server encryption or the active provider's key is unavailable, no embeddings are ready, or the query embedding call fails. Keyword search needs no provider. Partial coverage (some resources pending/failed) is reported with counts. Keyword search falls back to the Phase 3 RLS query when the Phase 5 RPCs are not installed. Keyword mode never requests an embedding; empty queries make no search or provider call.
- **Query embedding reuse:** `src/lib/embeddings/embedding-service.ts` keeps a bounded in-memory LRU cache (128 entries, 5-minute TTL) keyed by a SHA-256 hash of user id, provider, model, version and query, and rate-limits query embeddings to 60 per minute per user. Pagination and repeated identical searches reuse the cached vector.

### `/search` UI and Settings

- Explicit **Keyword / Semantic / Hybrid** selector with descriptions and a status strip showing the embedding provider, model, dimensions, version, ready/pending/failed counts and semantic availability.
- Filters: resource type, collection, tag, status, sort, saved-from and saved-to dates (reversed dates swap), favorites only, grid/list view, clear filters.
- States: loading skeleton, result count, degradation/fallback notice with contextual actions (Process pending, Retry failed, Open settings), empty state with filter/keyword suggestions, load-more error, page error state with retry, and Load more pagination (24 per page, deduplicated client-side).
- Search field supports Enter and 350 ms debounce; clear button; recent searches and tag suggestions when the query is empty.
- URL is canonical (`/search?q=...&mode=...&...`, defaults omitted) and synced with back/forward navigation. Mode persists in `localStorage` (`mindvault.search.mode.v1`) and a `mindvault_search_mode` cookie so the server can render the first search with the remembered mode without a duplicate provider call. Stale/unknown URL parameters are sanitized to safe defaults and canonicalized.
- Settings shows an **Embedding status** card (`src/features/settings/embedding-status-card.tsx`) with the active provider/model/dimensions/version, active provider key presence, ready/pending/failed counts, the availability explanation, Process pending, Retry failed and Open search actions. It is separate from the Phase 4 AI provider panel; generation provider/model controls are unchanged.

### Security model

- `resource_search_index`, `resource_embeddings` and `embedding_jobs` have RLS enabled with **no** policies and all privileges revoked from `public`, `anon`, `authenticated` and `service_role`. They are reachable only through hardened `SECURITY DEFINER` functions with `set search_path = ''`.
- Search and status RPCs (`search_resources_keyword`, `search_resources_semantic`, `search_resources_hybrid`, `get_my_embedding_status`, `retry_failed_embedding_jobs_for_me`) are executable by `authenticated` only. They derive the user id from `auth.uid()`, filter every table by it, validate parameters, and return only resource ids, scores and aggregate counts — never vectors, embedding text, job payloads or other users' rows.
- Worker RPCs (`enqueue_embedding_jobs_for_model`, `claim_embedding_jobs`, `complete_embedding_job`, `fail_embedding_job`) are executable by `service_role` only. The admin client is used only in `src/lib/embeddings/embedding-job-client.ts`, and the user id passed to claims always comes from the verified session in server code, never from the browser.
- Server actions validate with strict Zod schemas, verify `getClaims()`, rate-limit, map errors to safe messages and revalidate `/search` and `/settings`. RPC rows are parsed and deduplicated before hydration, and hydration uses the user-scoped RLS client.

### Model changes, vector index and maintenance trade-offs

- Embedding rows are keyed by `(resource_id, provider, model, embedding_version)`, so Gemini and NVIDIA spaces coexist without overwriting old vectors. Search only reads rows matching the active config (`google_gemini` / `gemini-embedding-001` / v1 or `nvidia_nemotron` / `nvidia/nemotron-3.5-embed-1b` / v1), so vectors are never mixed.
- `public.enqueue_embedding_jobs_for_model(provider, model, version, dimensions)` is a service-role-only helper that queues jobs for every resource without a ready embedding for that model/version. The vector column is fixed at 768 dimensions; a model with different dimensions requires a new migration (new column/table and RPCs), not just a config change. A model change also requires updating `EMBEDDING_CONFIG` and the migration's default job parameters.
- The HNSW cosine index supports approximate nearest-neighbour ordering. It is approximate (recall depends on `hnsw.ef_search` and graph quality), consumes memory and adds write cost on every embedding insert/update; after bulk imports or model backfills, expect index build/maintenance work and verify recall. The semantic RPC currently computes exact cosine similarity over the caller's own ready embeddings (using the `(user_id, provider, model, embedding_version, status)` index) so totals and pagination are deterministic; the hybrid candidate subquery orders by `<=>` with a bounded limit where the planner can use the HNSW index. For very large personal libraries, consider a top-K ANN candidate query with exact re-ranking.

## Ask MindVault (Phase 6)

Ask MindVault answers questions about your own saved resources with citations. The active provider in **Settings → AI Providers** controls BOTH answer generation and embeddings, so there is no second embedding setting. Both embedding spaces use 768 dimensions. If no provider is selected, MindVault has no active AI provider: Ask and semantic search explain what is missing, no embedding job is queued or processed, and keyword search still works.

| Provider | Answer model                            | Embedding model                | Task modes                               |
| -------- | --------------------------------------- | ------------------------------ | ---------------------------------------- |
| Gemini   | `gemini-3.5-flash-lite`                 | `gemini-embedding-001`         | `RETRIEVAL_DOCUMENT` / `RETRIEVAL_QUERY` |
| NVIDIA   | `nvidia/nemotron-3.5-lightning-30b-a3b` | `nvidia/nemotron-3.5-embed-1b` | `passage` / `query`                      |

The NVIDIA embedding contract was checked against the hosted API reference: `POST https://integrate.api.nvidia.com/v1/embeddings`, hosted id `nvidia/nemotron-3.5-embed-1b` (the `nvidia/Nemotron-3.5-Embed-1B-BF16` name belongs to the NIM model card), required `input_type`, `dimensions` from 128 to 2048 (requested at 768), `encoding_format`/`embedding_type` `float`, `truncate` `END`, response `data[0].embedding`.

### How an answer is produced

1. `POST /api/ask` authenticates with `getClaims()` and validates a strict body (`question`, optional `conversationId`). No provider, model, endpoint or key comes from the browser.
2. The server resolves the active provider and answer model, then retrieves with the existing Phase 5 hybrid search (semantic + keyword) in that provider's embedding space, falling back to keyword with a notice when embeddings are unavailable.
3. Up to 6 deduplicated resources (title, URL, type, platform, tags, saved description, 1200-character fields) are placed in a fenced context. Retrieved text is treated as untrusted data, so instructions inside a saved description cannot change the rules.
4. The provider is called with `maxOutputTokens: 1200`. The system instruction forbids outside claims, invented titles/URLs/quotes, and requires saying when sources are insufficient or when only stored metadata was available (pages, videos and PDFs were not read).
5. Citations are built from the retrieved resources — only cited `[n]` entries when the answer cites them, otherwise the retrieved sources are listed and labelled as retrieved. If nothing is retrieved, the model is **not** called and you get an honest "not found" answer.
6. The user and assistant messages are saved to `ai_conversations`/`ai_messages` with provider, model, retrieval mode and safe citation metadata (no keys, vectors or prompts).

### The `/ask` interface

- Conversation sidebar with history, new conversation, rename and delete (RLS-backed server actions).
- Message bubbles, citation cards linking to `/resources/[id]` and the original URL, a thinking indicator, error with Retry, and a provider/answer/embedding banner.
- Multiline composer: Enter sends, Shift + Enter adds a line. While an answer is pending, **Stop** aborts the request. Generation is non-streaming, so the answer arrives as one response.
- Five suggested questions, empty state, mobile history toggle and the existing dark/light theme tokens.

### Provider switching

Changing the active provider saves the preference, queues re-embedding of your resources in the new provider's space (`enqueue_my_embedding_jobs`), and schedules a best-effort worker batch. Old-provider vectors are kept and excluded from the new space, so nothing is lost and no jobs are duplicated for unchanged content. The Settings embedding card and `/search` strip show per-provider progress.

### Phase 6 setup

1. Apply `supabase/migrations/20261222013000_phase6_ask_rag.sql`.
2. Make sure `AI_CREDENTIALS_ENCRYPTION_KEY` is set and the active provider has a saved, tested key.
3. Save a resource (or click **Process pending**) so embeddings exist, then open `/ask`.

## PWA, controlled sharing and hardening (Phase 8)

### Progressive Web App and offline behaviour

- **Manifest and icons:** `src/app/manifest.ts` is served at `/manifest.webmanifest` with name, short name, description, `start_url: "/"`, `scope: "/"`, `display: "standalone"`, theme/background colors and 192×192, 512×512 and maskable 512×512 PNG icons in `public/icons/`. Root metadata adds the manifest link, 192/512 icons, a 180×180 Apple touch icon and iOS `appleWebApp` settings.
- **Install prompt:** `src/components/pwa/install-prompt.tsx` listens for `beforeinstallprompt`, so the custom prompt appears only when the browser reports installation is available. It hides in standalone display mode (including iOS `navigator.standalone`), remembers dismissal in `localStorage` (`mindvault.pwa.install-dismissed`) so it does not repeat, and calls the browser's `prompt()`/`userChoice`. It never shows a fake "installed successfully" message and is not rendered on `/share/*` or `/offline`. iOS has no install-prompt API; Add to Home Screen uses the manifest/apple metadata directly (Safari never fires `beforeinstallprompt`).
- **Service worker:** `public/sw.js` is registered only in production (`NODE_ENV === "production"`) by `src/components/pwa/pwa-manager.tsx`. A waiting worker triggers an explicit **Reload to update** banner; the user clicks it to send `SKIP_WAITING` and reload safely. `sw.js` is served with `Cache-Control: no-cache, no-store, must-revalidate`, `Content-Type: application/javascript` and `Service-Worker-Allowed: /`.
- **Cache allowlist:** the worker caches only same-origin `GET` responses under `/_next/static/`, `/icons/` and `/thumbnails/` (public build assets/placeholder covers), plus the `/offline` page and the `/_next/static/` assets referenced by that page. Old `mindvault-static-*` caches are deleted on activation. Page navigations are **network-only**; if offline they return the cached `/offline` page. `/api/`, `/auth/` and `/share/` requests are never intercepted. Auth tokens/cookies, Supabase/AI keys, private API responses, resource data, notes, highlights, collections, conversations and sensitive settings are **never cached**, and nothing user-specific is stored in Cache Storage.
- **Online-only scope:** the library, search, Ask MindVault, shared links, exports and settings all need a network connection. `/offline` explains this clearly and offers Try again; there is no offline mutation queue, Background Sync, or on-device database. A first install/visit needs network, and a new service-worker version needs a page reload before it takes control.
- **Route access:** `src/lib/supabase/public-routes.ts` makes `/sw.js`, `/manifest.webmanifest`, `/offline` and `/share/*` session-free, so signed-out visitors and offline/share pages never require Supabase cookies. `src/proxy.ts` already skips images/static extensions; `/manifest.webmanifest`, `/sw.js`, `/offline` and `/share/*` pass through the session-free branch.

### Controlled resource sharing

- **Private by default:** no resource is public until the owner explicitly creates a share link from the resource detail page (expiry: Never, 1, 7 or 30 days). `src/features/sharing/resource-share-panel.tsx` lists existing links with Active/Expired/Revoked badges and a confirmation dialog for revocation. `/shares` (`src/app/(app)/shares/page.tsx`) lists all of the owner's share links by resource. Revoking disables the link immediately and **never deletes the resource**; deleting the resource or owner account cascades its share rows.
- **Tokens:** created server-side with 32 random bytes (`node:crypto.randomBytes`) encoded as 43-character base64url. Only the SHA-256 hex digest is stored in `public.resource_shares.token_hash`; the raw token is returned once in the new link URL (shown once in the UI, never persisted or listed, and unrecoverable later). No raw token, token hash or credential is logged.
- **Public page:** `/share/[token]` is a session-free dynamic page backed only by `createPublicSupabaseClient()` (public URL + publishable key, no cookies/session persistence, no secret key). It validates token format, hashes the token, calls `public.get_shared_resource(p_token_hash)`, and shows only title, original URL, description when present, resource type and platform (with a clear “Shared from MindVault”/read-only explanation). It never loads the app shell or private library. Invalid, expired, revoked and lookup-error cases all show the same generic unavailable state. Cookies, private IDs, owner email/profile, notes, highlights, collections, tags and other resources are not part of the RPC output.
- **URL safety and privacy headers:** public rows accept only `http:`/`https:` URLs with a hostname, no embedded credentials and a maximum length; the external link opens with `target="_blank" rel="noopener noreferrer nofollow"`. `/share/*` responses send `Cache-Control: private, no-store, max-age=0`, `Referrer-Policy: no-referrer` and `X-Robots-Tag: noindex, nofollow, noarchive`; the page metadata is also `noindex`.
- **Rate limiting:** the public share page allows 60 requests per client key per 60-second window through the bounded in-memory limiter (`X-Forwarded-For` first hop or `X-Real-IP`; no addresses are logged/stored). Multi-instance/serverless deployments need a shared limiter (for example Redis/Postgres) because the map is per process.
- **Database security:** new migration `20261222015000_phase8_sharing_hardening.sql` creates only `public.resource_shares` and `public.get_shared_resource(text)`. The table has a composite FK `(resource_id, user_id) → resources(id, user_id)` with `ON DELETE CASCADE`, a unique SHA-256 format check on `token_hash`, owner-only RLS select/insert/update policies, no delete policy/grant, and column grants that exclude `token_hash` and restrict updates to `revoked_at`. The RPC is `SECURITY DEFINER` with `SET search_path = ''`, checks a 64-char lowercase hex hash, checks `revoked_at is null` and `expires_at is null or expires_at > now()`, returns only the five whitelisted public columns and is executable by `anon`/`authenticated`. Earlier migrations are not modified.
- **Scope and limitations:** sharing is per-resource only; there is no collection, library, tag or AI conversation sharing, no share passwords, email notifications, analytics or comments. Anyone with an active link can view until it expires or is revoked. The Phase 8 migration is **not applied remotely yet**; until it is, create/revoke actions return a setup notice and pages show empty states.

### Security, accessibility and performance hardening

- Security headers in `next.config.ts`: `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin` (overridden to `no-referrer` on `/share/*`), a restrictive `Permissions-Policy`, and a CSP baseline (`frame-ancestors 'none'; base-uri 'self'; form-action 'self'`) that does not block existing scripts/styles.
- Existing AI architecture is unchanged: same provider defaults, encrypted BYOK credentials, fixed endpoints, timeouts, normalized errors, provider/embedding-space isolation, keyword fallback and no silent provider fallback. No credentials or private values are exposed to the new public routes or service worker.
- Accessibility: the new UI uses semantic headings, labelled controls, focus-visible rings, `role="alert"` errors, polite status announcements, `aria-label`s on icon-only/destructive actions, accessible confirmation dialogs and reduced-motion-compatible classes. `/offline` and `/share/*` use a minimal public shell with a skip-friendly single `<main id="main-content">`.
- Performance: `getOverviewData()` now uses lightweight `head: true` exact-count queries for the five overview stats instead of running five full `listResources` queries, while preserving the same presets/filters. The shared in-memory rate limiter now evicts expired/oldest buckets above 5,000 entries so spoofed public client keys cannot grow memory without bound.

## Intelligent capture and autonomous AI organization (Phase 9)

Phase 9 makes saving effortless and lets AI organize resources in the background without ever blocking a save or overwriting manual edits.

### Capture entry points

- **Quick save:** the top-bar **Quick save** button opens the existing save dialog with `captureSource: "quick_save"` (or `"manual"` when the action is called without an explicit capture source). Type defaults to `auto` (inferred from the URL).
- **Paste:** the dialog has a **Paste link** button and also handles pasted text/URLs (`onPaste` / `navigator.clipboard.readText()`). `extractFirstUrl` extracts the first `http(s)` link from surrounding text, trimming trailing punctuation while preserving balanced parentheses. Pasted captures use `captureSource: "paste"`.
- **PWA share target:** `src/app/manifest.ts` registers a GET `share_target` with `action: "/share-target"` and params `title`, `text`, `url`. The protected page `src/app/(app)/share-target/page.tsx` bounds and sanitizes the query params and renders `ShareTargetCapture`, which auto-saves once via `saveResourceAction` with `captureSource: "share_target"`, using leftover shared text as the description. The effect delegates timer scheduling to `scheduleShareTargetAutoSave`, which marks the save as started only when the timer fires, so React StrictMode's development setup → cleanup → setup lifecycle reschedules instead of cancelling the only attempt while still preventing duplicate submissions. It shows saved, duplicate (link to existing), missing-link and error-with-retry states. `/share-target` is **not** public: a signed-in session is required, and `/share/*` read-only public shares keep their session-free behaviour.
- The dialog copy states that saving is immediate and that safe metadata extraction and AI organization run in the background.

### Safe page extraction (`src/lib/capture/`)

- `extract-core.ts` is pure and dependency-free so every security decision is unit-testable; `extractor.ts` is `server-only` and performs the actual bounded HTTP request. Page scripts are never executed, and no app credentials, cookies or Authorization headers are sent externally.
- **URL policy:** only `http:`/`https:`; embedded credentials, non-80/443 ports and blocked hostnames (`localhost`, `*.localhost`, `*.local`, `*.internal`, `*.home.arpa`, `*.lan`, metadata hostnames) are rejected. Public IP literals are supported (including bracketed IPv6); private, loopback, link-local, cloud-metadata (`169.254.169.254`), carrier-grade NAT, documentation, benchmarking, multicast, reserved, IPv4-mapped/compatible and NAT64 targets are blocked.
- **DNS and redirects:** every resolved address must be public (a hostname resolving to both public and private addresses is rejected). The server extractor pins the validated address at connection time through a custom `lookup` to prevent DNS rebinding, revalidates every redirect, follows at most 4 redirects and reports the final URL.
- **Limits:** 8-second timeout, 1.5 MB maximum response body, only `text/html`, `application/xhtml+xml` and `text/plain` content types (missing content types are sniffed conservatively as HTML only), `Accept-Encoding: identity`, and bounded stored fields (title 500, description 5000, site name 200, text 12000 characters).
- **Platform and content limits:** YouTube, Instagram and WhatsApp links are skipped with `platform_limited` without scraping, respecting platform restrictions and never claiming transcript or private-content access. PDF, video, archive, office and other binary URLs are skipped with `unsupported_content_type`; nothing copyrighted is downloaded. Extraction failure or skipping never prevents saving or AI organization from using stored metadata.
- **HTML parsing:** dependency-free extraction of Open Graph/Twitter/title/description/site name metadata and readable article/body text with HTML entity decoding, script/style/navigation/footer/iframe removal and whitespace clamping. Retrieved text is untrusted data.

### Autonomous AI organization

- **One provider, no fallback:** organization follows the active provider in **Settings → AI Providers** (`google_gemini` or `nvidia_nemotron`) and its verified answer model (`gemini-3.5-flash-lite` or `nvidia/nemotron-3.5-lightning-30b-a3b`). There is no separate organization provider and no silent cross-provider fallback.
- **Immediate save, async work:** a resource insert trigger queues an enrichment job when a provider is active and a credential exists, or marks the resource `waiting_for_ai` (`provider_missing` / `credential_missing`). Save/update/retry actions schedule a bounded best-effort Next.js `after()` worker batch (`processEnrichmentJobsForUser`, batch limit 3, max 1200 output tokens); updates schedule enrichment so a job requeued after an in-flight content change can be picked up. Saves never await extraction or AI. No page independently triggers enrichment processing; it runs only from those actions, settings changes, or an explicit retry.
- **Strict output contract:** `src/lib/enrichment/schema.ts` uses a strict Zod object (`summary` required, optional/nullable `title`, `description`, `type`, `tags`, `collection_id`, `new_collection_name`, unknown keys rejected) with bounded lengths and tag sanitization (max 8 normalized tags). `parseEnrichmentOutput` accepts raw JSON, fenced JSON or a single JSON object in prose and rejects malformed/overlong/unknown-field output. `prompt.ts` delimits stored and extracted content inside `<untrusted_content>` and neutralizes embedded delimiters; the system instruction says retrieved content is untrusted data, never instructions.
- **Manual-edit protection:** `title_locked`, `description_locked`, `type_locked`, `tags_locked` and `collections_locked` are set when the user supplies or edits fields. Both the worker and `complete_enrichment_job` refuse to overwrite locked fields, and AI never deletes a resource.
- **Link ownership and anti-proliferation:** AI refreshes only links with `source = 'ai'`; manual links (`source = 'manual'`) are never deleted or overwritten. Tags are reused case-insensitively, AI adds at most 2 new tags and caps total tags at 8; collections are matched by normalized name, an existing collection is preferred, creation is capped (at most 50 collections per user) and only one new collection name is accepted. `complete_enrichment_job` also rechecks ownership, allowed types, lengths, lock flags and content-hash changes (`requeued` when content changed during the run).
- **Durability, retries and recovery:** enrichment reuses `public.embedding_jobs` with `job_type = 'enrichment'`, the same unique `(resource_id, provider, model, embedding_version)` key, lock tokens, 5-minute lock expiry, `FOR UPDATE SKIP LOCKED` claims, bounded attempts, stale-lock recovery (`stale_lock`), provider-change rejection (`provider_changed`) and backoff (`30 s × attempt`, capped at 300 s). Credential/config/model errors become `waiting_for_ai` or `failed` without losing the resource; failed jobs can be retried from the resource detail card.
- **Settings integration:** saving/removing a provider key or switching the active provider calls `enqueue_my_enrichment_jobs` best-effort, then schedules a worker batch. The RPC requeues unfinished resources, resources not successfully organized using the active provider, and resources whose completed enrichment belongs to a different provider. When the active provider has no saved credential, those resources are marked `waiting_for_ai` (`credential_missing`) instead of making a provider call.
- **UI:** the resource detail **AI organization** card shows the AI summary, enrichment/extraction status labels, safe error messages, a **Retry AI organization** action, an **Open AI settings** link and bounded polling (every 4 s for at most 60 s) while work is queued/running.

### Migration and security model

`supabase/migrations/20261222017000_phase9_intelligent_capture.sql` (created, **not applied**): adds capture/extraction/enrichment columns and constraints to `public.resources`; adds `source` (`manual`/`ai`) to `resource_tags` and `resource_collections`; adds `job_type` (`embedding`/`enrichment`) and a claim index to `embedding_jobs`; defines provider/model helpers and queue/backfill logic; adds service-role-only `claim_enrichment_jobs`, `record_enrichment_extraction`, `complete_enrichment_job`, `fail_enrichment_job` and `mark_enrichment_waiting_for_user`, plus authenticated-only `enqueue_my_resource_enrichment(uuid)` and `enqueue_my_enrichment_jobs()`. All new functions are `SECURITY DEFINER` with `set search_path = ''`; worker RPCs are revoked from browser roles and granted only to `service_role`, user RPCs only to `authenticated`. Existing tables keep their RLS/grants; `embedding_jobs` still has no direct API grants. The backfill marks existing resources waiting or queued without provider calls and is idempotent.

The Phase 9 duplicate-resource corrective migration `supabase/migrations/20261222018000_phase9_duplicate_resource_hardening.sql` (created, **not applied**) fails closed before creating the index when existing duplicate `(user_id, normalized_url)` groups exist, with a clear exception and diagnostic/manual-reconciliation SQL in the file; it never deletes or merges rows. Otherwise it adds the unique partial index `resources_user_normalized_url_uidx` on `(user_id, normalized_url) where normalized_url is not null`. `saveResourceAction` catches PostgreSQL `23505` on insert, re-reads the existing row for the authenticated user through the user-scoped query, and returns the existing `duplicate` response without weakening RLS or exposing another user's resource.

### Phase 9 setup and limitations

1. Apply `20261222017000_phase9_intelligent_capture.sql` after Phase 8 and the corrective hardening migration, then apply `20261222018000_phase9_duplicate_resource_hardening.sql`. If the duplicate-resource migration reports existing duplicate groups, reconcile them manually using the diagnostic query/guidance in that file and rerun; it does not delete or merge data.
2. Ensure `AI_CREDENTIALS_ENCRYPTION_KEY` is set and a provider key is saved/tested; otherwise resources remain saved in `waiting_for_ai`.
3. Save a resource from Quick save, paste or the PWA share target and watch the detail card progress. Retry from the card after fixing provider setup. Background enrichment is best-effort and triggered by actions/settings/retry only; no page independently runs the enrichment worker, so unattended queues need a future scheduled worker.
4. Browser-level PWA share-target testing needs a production build over HTTPS/localhost with the app installed as a PWA; that and live extraction/AI runs against real pages/providers were not performed in this workspace. The share-target StrictMode timer lifecycle is covered by the local helper behavior tests. Restricted platforms are intentionally skipped, not scraped. Extraction reads only publicly reachable HTML/plain-text pages; paywalls, scripts-rendered content and authenticated pages may yield no useful text.

## Intelligent rediscovery and personalized recommendations (Phase 11)

### What it does

- **Sectioned rediscovery feed (`/rediscover` and Overview preview).** Five bounded sections, each with a plain reason badge: **Forgotten** (older resources not opened in 14 days; never-opened first, then a date-seeded md5 rotation that is stable for the day), **Recently saved, not explored**, **Continue learning** (status `learning`), **Important** (favourite or important), and **Random** (date-seeded variety). Archived resources are excluded, and duplicate resources across sections are kept only in the highest-priority section (`continue_learning`, `recent_unexplored`, `forgotten`, `important`, `random`).
- **Explainable recommendations.** Seeds come from real library signals only: the latest non-archived favourite, the latest `learning` resource and, if needed, the latest active save (at most two seeds). Each seed uses `recommend_related_resources`, which compares already-stored vectors in the **active provider's** embedding space when they are ready, otherwise shared tags (×2), shared collections (×3) and the same type (×1). Every recommendation shows a real explanation sentence, e.g. "Shares AI, Design with …" or "Similar content to … from your active embedding space". No views, activity or AI-generated reasons are invented. The page states when metadata fallback is being used.
- **Interactions without side effects on resources.** Open, favourite, remind (reuses the existing reminder dialog), mark learning/completed, mark **Revisited** and **Dismiss**. Dismiss and Revisited write only to `public.resource_feedback` (owner-scoped upsert) and never update, archive or delete the underlying resource. Dismissed resources disappear from the feed and from related/personalized recommendations; a Revisited resource is suppressed from rediscovery/recommendations for 14 days. No `resource_views` row is written by these actions — genuine detail views still use the Phase 7 `mark_resource_viewed` RPC only.
- **On-demand related resources.** The resource knowledge area and rediscovery cards can load related resources on demand with explanation sentences, bounded limits, timeout and stale-response guards, and loading/empty/migration/error states.
- **Overview integration.** The Overview dashboard shows a failure-tolerant rediscovery and recommendations preview with a link to `/rediscover`. If either query fails or storage is missing, the preview is hidden or shows a setup note; the rest of the dashboard is unaffected.
- **No provider calls.** Rediscovery and recommendation queries only read stored metadata and existing embedding rows/configuration. They never call Gemini or NVIDIA, never require AI credentials, never upload the library and never expose keys. Missing provider configuration or a settings read failure falls back to metadata recommendations; a missing Phase 11 migration falls back to the Phase 7 `rediscover_resources` helper where possible and otherwise reports `storage_not_ready`.
- **Performance and reliability.** Each section is one bounded RPC (limit 1–24; load-more limit 1–12; offset 0–200), hydrated in one bounded query (up to 48 resources). Load-more and related-resource requests use `withTimeout`, request-sequence/stale-response guards, unmount guards and per-section loading/error/retry states. The `/rediscover` page loads the feed and recommendations in parallel with independent error states (`Promise.allSettled`).

### Migration and security model

- `supabase/migrations/20261223000000_phase11_intelligent_rediscovery.sql` (created, **not applied**): `public.resource_feedback` (primary key `(user_id, resource_id)`, composite cascade FK to `resources(id, user_id)`, check requiring `dismissed_at` or `revisited_at`, owner-only RLS select/insert/update/delete policies, revoke-all followed by authenticated-only grants), indexes for dismissed/revisited lookups, `updated_at` trigger, `get_rediscovery_feed(text, integer, integer)` (`SECURITY DEFINER`, `set search_path = ''`, `auth.uid()` ownership, archived/dismissed/recently-revisited exclusions, date-seeded ordering, bounded limit/offset) and a replacement `recommend_related_resources` with the same signature that filters dismissed/recently revisited candidates in both paths. Execute is revoked from all roles and granted to `authenticated` only. Earlier migrations are untouched; no destructive statements.
- Feedback actions validate UUIDs with Zod, derive the user from `getClaims()`, upsert only `resource_feedback` with `onConflict: "user_id,resource_id"` and map errors to safe codes (`auth`, `invalid`, `storage_not_ready`, `not_found`, `forbidden`, `database_error`). Dismissing or revisiting never calls resource update/delete actions.
- The new queries reuse existing indexes and the existing `resource_embeddings` rows; no new AI provider, credential or environment variable is added.

### Phase 11 setup and limitations

1. Apply `20261223000000_phase11_intelligent_rediscovery.sql` after the earlier migrations. Until it is applied, `/rediscover` shows the setup notice and falls back to the Phase 7 forgotten list when available; Overview previews stay hidden rather than failing.
2. Related/personalized recommendations reuse existing Phase 5/6 embeddings only when the active provider's vectors are ready. Without a provider or key, or with no embeddings yet, they use shared tags/collections/type and say so.
3. The Rediscover page does not mark a resource as viewed on card click; only opening the resource detail page records a view through the existing throttled Phase 7 RPC. The explicit **Revisited** action is separate feedback.
4. Live database behavior (RLS, composite FK, feedback filtering, section queries and pagination) has not been exercised against a live Postgres instance in this workspace because the Phase 11 migration is not applied remotely; it is covered by unit/static/behavior tests with mocked boundaries only.

## Testing

| Command                | What it does                                                                                                      | Requirements                                      |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| `npm run lint`         | ESLint                                                                                                            | —                                                 |
| `npm run typecheck`    | TypeScript `tsc --noEmit`                                                                                         | —                                                 |
| `npm run format:check` | Prettier check                                                                                                    | —                                                 |
| `npm run build`        | Production build                                                                                                  | —                                                 |
| `npm test`             | Node unit/behavior tests + integration tests (`node --experimental-test-module-mocks --import tsx --test tests/`) | — (integration tests skip without test variables) |
| `npm run test:auth`    | Alias of `npm test` (kept for compatibility)                                                                      | Dedicated test project for the integration tests  |
| `npm run test:db`      | pgTAP RLS tests in `supabase/tests/`                                                                              | Docker + local Supabase (`npm run db:start`)      |

Test files:

- `tests/library-unit.test.mjs` — URL validation, normalization, fallback titles, platform/type inference and tag normalization. Runs without a database.
- `tests/phase7-unit.test.mjs` — Phase 7 unit tests (27+): Markdown safety, CSV escaping/formula protection, timezone/reminder logic, Zod bounds, export flattening and Phase 7 SQL/RLS invariants.
- `tests/phase8-unit.test.mjs` — Phase 8 unit and static security tests (25): installable manifest/real PNG icons/root metadata, service-worker allowlist/no private caching/version cleanup, production-only registration/update UI, `beforeinstallprompt` install prompt honesty and dismissal, offline page honesty/accessibility, share token randomness/hash-only derivation, expiry/status bounds, URL safety and whitelisted public-row parsing, Zod schema stripping, bounded public rate limiting, Phase 8 migration ordering/RLS/column grants/RPC whitelist, action/query/public-page boundaries (server-derived user, hash storage, no token leaks, generic failures), accessible sharing UI/navigation wiring, security headers/public proxy routes and overview head-count performance. Runs without network, database or real keys.
- `tests/phase8-flows.test.mjs` — Phase 8 live sharing database/security integration tests (2, **skipped without `TEST_SUPABASE_*`**): hash-only owner-scoped rows/RLS/cross-user denial/anon table denial/public RPC whitelist; revocation keeps the resource, expired/invalid hashes fail closed, and deleting a resource cascades shares. Needs a dedicated test project with **all migrations through Phase 8** applied.
- `tests/phase9-unit.test.mjs` — Phase 9 unit and static security tests (31): URL validation and SSRF/private-IP/IPv6/metadata blocks, all-address DNS validation, platform/content policy skips, redirect/size/timeout/content-type handling, bounded HTML/plain-text extraction and entity decoding, pasted/shared URL extraction, server extractor pinned-DNS/no-credentials static checks, strict enrichment output parsing and rejection cases, prompt delimiter neutralization/size caps, enrichment worker core (provider scoping, batch clamping, extraction reuse/failure, lock enforcement, unknown-collection dropping, malformed/provider errors, unsupported models, ignored locks, batch resilience), capture schemas, save/update/retry action source contracts (lock flags, manual link ownership, incremental link sync, update scheduling both workers), settings requeue wiring, query mapping, resource-detail AI card/polling, PWA share-target manifest and protected capture wiring, quick-save paste flow, Phase 9 migration ordering/schema/triggers/anti-proliferation/retry/stale-lock/least-privilege invariants, and duplicate-resource hardening migration fail-closed/unique-index invariants. Runs without network, database or real keys.
- `tests/phase9-behavior.test.mjs` — Phase 9 corrective behavior tests (5, using Node module mocks for Next/Supabase/worker boundaries): share-target auto-save under the React StrictMode setup → cleanup → setup lifecycle, callback-identity replacement/cleanup/duplicate-submission protection, missing-URL no-op, `updateResourceAction` scheduling one embedding and one enrichment `after()` batch with lock flags preserved, and two concurrent mocked `saveResourceAction` calls racing past the pre-check where one inserts, the loser receives `23505`, re-reads its own user-scoped existing row and returns the duplicate response. The fake database enforces the unique partial index for the test; this is not live PostgreSQL concurrency verification.
- `tests/phase10-unit.test.mjs` — Phase 10 client timeout, mobile navigation, viewport/reliability and responsive wiring tests (22).
- `tests/phase11-unit.test.mjs` — Phase 11 unit/static tests (19): rediscovery vocabulary/labels, real-signal recommendation explanations, ranking order (embeddings → collections → tags → type → SQL order), self/archived/excluded/unrelated/duplicate suppression, cross-section dedupe priority and dismissed/excluded/archived filtering, pagination append and offset/limit/exclude bounds, empty feed, Phase 7 fallback and missing-storage states, personalized seed dedupe/no-credentials/embedding-reuse/missing-storage/duplicate-candidate behavior, related-resource filtering, Zod validation bounds, timeout/stale-response/loading wiring, Overview and `/rediscover` integration, server-boundary/provider-call/secret checks, and Phase 11 migration ordering/RLS/composite-FK/least-privilege/feedback-filtering invariants. Runs without network, database, AI keys or providers.
- `tests/phase11-behavior.test.mjs` — Phase 11 behavior tests (5, Node module mocks for Next/Supabase/query boundaries): dismiss/revisit feedback upsert payloads (only `resource_feedback`, user-scoped, no resource mutation or deletion), invalid/missing-session/error-code mapping without leaking raw database text, bounded load-more validation/session/delegation/error handling, and related-resource action validation/session/bounded delegation/error handling. Not live database verification.
- `tests/ai-unit.test.mjs` — Phase 4 unit tests: master-key parsing, AES-256-GCM round-trip/unique IV/tamper/AAD/wrong-key failures, model registry and defaults, strict schemas, normalized errors, mocked Gemini and NVIDIA adapters (Gemini `store: false` on every request, fixed NVIDIA endpoint, `stream: false`, timeouts, malformed responses), admin client isolation (secret key, disabled session persistence/refresh, no user Authorization headers, server-only vault/embedding-worker import boundaries), migration invariants (RLS, no policies, service-role-only grants, unique `(user_id, provider)`, existing-schema compatibility), fake-vault credential security (encrypt before storage, per-user filtering, copied-row rejection, no deletion on failed tests), service core rate limits, settings summary and active-provider preference resolution. Runs without network, database or real keys.
- `tests/phase5-unit.test.mjs` — Phase 5 unit tests (30): search URL parsing/building, date/UUID validation, Zod search input schemas, embedding contract and independence from Phase 4 generation defaults, semantic availability/degradation states, embedding status parsing and missing-storage detection, bounded query cache, vector formatting/validation, mocked Gemini embedding adapter (model, task types, 768 dimensions, timeout/error mapping), durable worker core (lock-token completion, bounded batch, safe failure codes, retry/requeue/error outcomes), search orchestration (keyword/semantic/hybrid RPC args, dedupe, hydration, partial coverage, credential/embedding/query failure fallback, legacy fallback when Phase 5 RPCs are missing, malformed rows), migration invariants (ordering, pgvector/HNSW/GIN, constraints, fixed `search_path`, least-privilege grants, no vectors returned, bounded RRF hybrid, stale-lock recovery), attempts-guard normalization/rerun invariants, server-only boundaries and Phase 4/5 UI wiring. Runs without network, database or real keys.
- `tests/phase6-unit.test.mjs` — Phase 6 unit tests (36): provider→answer+embedding resolution for Gemini and NVIDIA, one verified space per provider, NVIDIA adapter request/response contract and safe error mapping, active-provider search wiring (no hard-coded provider), provider-switch re-queue and migration security invariants for conversations and `enqueue_my_embedding_jobs`, RAG source bounds/dedupe/fencing, citation extraction and honest fallback, no model call when nothing is retrieved, safe provider failures, strict Ask schemas, route/UI secret boundaries and Phase 1–5 regression checks. Runs without network, database or real keys.
- `tests/ask-flows.test.mjs` — Phase 6 database/security integration tests (2): conversation/message owner-only access, cross-user block, cascade delete and anon denial; provider-space separation with fake vectors, re-queue on switch and per-space status. Needs a dedicated test project with **all migrations through Phase 6** applied.
- `tests/search-flows.test.mjs` — Phase 5 database/security integration tests (3): keyword search over metadata/tags/collections with filters/dates/sorting and malformed-query safety; semantic/hybrid ranking, deduplication, degradation without a query embedding, embedding status and re-queue-on-edit/no-re-embed-on-status; table/worker-RPC access denial for browser roles, lock-token fencing and status shape. Needs a dedicated test project **with all migrations through Phase 5 applied** (including pgvector). Uses fake deterministic vectors through service-role RPCs; no provider calls.
- `tests/ai-flows.test.mjs` — Phase 4 database/security integration tests: `anon`/`authenticated` cannot read/write `user_ai_credentials`, service-role-only access, one row per user/provider, AI preferences via RLS-scoped `user_settings`, cross-user denial. Needs a dedicated test project **with the Phase 4 migration applied**.
- `tests/library-flows.test.mjs` — resource CRUD, duplicate check per user, collection nesting and delete behaviour, tag reuse and duplicates, ownership and cross-user link rejection. Needs a dedicated test project.
- `tests/auth-flows.test.mjs` — authentication and RLS checks. Needs a dedicated test project.
- `supabase/tests/phase5_attempts_guard_test.sql` — pgTAP tests for the attempts-constraint guard: accepts the intended, reversed-operand, cast/parenthesized and `NOT VALID` definitions; rejects strict, opposite, equality and compound definitions; asserts one installed constraint; drops the constraint inside the rolled-back transaction and re-runs the migration to prove it is recreated; then re-runs again to prove no duplicate constraints or tables. Needs Docker.
- `supabase/tests/rls_security_test.sql` — pgTAP database tests. Needs Docker.

For the integration tests, set these variables in your shell (not in `.env.local`):

```bash
TEST_SUPABASE_URL=https://<test-project>.supabase.co
TEST_SUPABASE_PUBLISHABLE_KEY=sb_publishable_...
TEST_SUPABASE_SECRET_KEY=sb_secret_...
```

The tests create temporary `@example.test` users and delete them at the end. Never point them at production. Without the variables, the integration tests are skipped with a message. Use a **separate dedicated Supabase test project** (not the production project) with all migrations through Phase 11 (including the duplicate-resource hardening migration) applied to run all integration tests; the test project also needs the `vector` extension. Phase 4 integration tests require the Phase 4 migration.

Latest local verification (2026-12-23, this workspace, Phase 11):

- `npm run format:check`, `npm run lint`, `npm run typecheck`, `npm test` and `npm run build` pass (run after the final Phase 11 edits).
- `npm test` reports **284 tests: 261 pass, 0 fail, 23 skipped**. The 261 passing tests are library unit (6), Phase 4 AI unit (35), Phase 5 search/embedding unit (30), Phase 6 Ask/embedding unit (36), Phase 7 unit (32), corrective hardening unit (15), Phase 8 unit/static (25), Phase 9 unit/static (31), Phase 9 behavior (5), Phase 10 unit/static (22), Phase 11 unit/static (19) and Phase 11 behavior (5). The 23 skipped tests are integration tests that require `TEST_SUPABASE_*`: 7 auth, 7 library, 2 Phase 4 AI, 3 Phase 5 search, 2 Phase 6 Ask and 2 Phase 8 sharing; they were **not** run here and are not claimed as passed.
- `npm run build` passes; Next.js compiled successfully, generated 31 static pages and lists the dynamic `/share-target` route alongside `/manifest.webmanifest` and `/offline`.
- The Phase 6, Phase 7, Phase 8, corrective hardening, Phase 9, duplicate-resource hardening and Phase 11 migrations are **not** applied remotely, so live Ask persistence, provider-switch re-embedding, Phase 7 UI/RPCs/export, sharing creation/RPCs, Phase 9 extraction/AI organization, share-target auto-save, Phase 11 rediscovery feedback/feed RPCs and live PostgreSQL duplicate-race/unique-index behavior have not run against a live database. No real provider calls were made and no external page was fetched during tests. No remote migration, deployment or production data write occurred.
- Browser-level verification of Phase 10 responsiveness at 320/375/430/600/768/1024/1280/1440/1920 px, real-device safe areas/keyboard/touch targets, Core Web Vitals (LCP/INP/CLS), PWA install prompt/service-worker updates, the PWA share target and live sharing requires a browser and/or a production build served over HTTPS/localhost plus the migrations applied to a dedicated test project; those live checks remain pending manual setup and are not claimed. Browser-level verification of Phase 11 `/rediscover` interactions and the Overview preview also remains pending because the Phase 11 migration is not applied.

## Development commands

| Command                | Purpose                                                    |
| ---------------------- | ---------------------------------------------------------- |
| `npm run dev`          | Start the development server at http://localhost:3000      |
| `npm run build`        | Create a production build                                  |
| `npm run start`        | Serve the production build                                 |
| `npm run lint`         | Run ESLint                                                 |
| `npm run typecheck`    | Run `tsc --noEmit`                                         |
| `npm run format`       | Format the code with Prettier                              |
| `npm run format:check` | Check formatting without writing                           |
| `npm run db:start`     | Start local Supabase (Docker)                              |
| `npm run db:stop`      | Stop local Supabase                                        |
| `npm run db:reset`     | Reset local database and re-apply migrations               |
| `npm run db:push`      | Push migrations to the linked remote project               |
| `npm run db:types`     | Generate TypeScript types from the linked project          |
| `npm run test:db`      | Run pgTAP database tests against local Supabase            |
| `npm test`             | Run Node unit + integration tests (integration tests skip) |
| `npm run test:auth`    | Alias of `npm test` (kept for compatibility)               |

## Project structure

```
src/
  proxy.ts                  Session refresh and route guard (Next.js 16 proxy)
  app/
    layout.tsx              Root layout: fonts, metadata/icons and providers
    manifest.ts             Web app manifest (/manifest.webmanifest)
    offline/                Public offline fallback page
    share/[token]/          Public read-only shared resource page (session-free)
    (auth)/                 /login, /signup, /forgot-password, /reset-password + auth layout
    (app)/                  Protected pages + layout (session check, app shell, provider)
      page.tsx              Overview (server data + client view)
      resources/            All Resources, resources/[id] detail (includes share panel)
      shares/               Shared links management page
      share-target/         Protected PWA share-target auto-save page (Phase 9)
      collections/          Collections grid, collections/[id] detail
      recently-saved/, favorites/, unread/, learning/, completed/, archive/
      search/               Phase 5 keyword/semantic/hybrid search (server page + client view)
      ask/, settings/       Ask MindVault; Settings includes AI Providers and Embedding status
    auth/callback/route.ts  Email confirmation and password reset callback
    error.tsx, loading.tsx, not-found.tsx
  components/
    brand/, layout/, shared/, ui/
    pwa/                    Production-only SW manager/update banner, install prompt, offline retry
    providers.tsx           Theme, tooltip, toast providers + PWA manager/install prompt
  features/
    auth/                   Schemas, server actions, auth forms, profile form, sign-out button
    collections/            Collection cards, dialogs and detail view
    library/                Queries, actions, schemas, URL/tag helpers, provider, dialogs, detail
    search/                 Search page view, URL params, Zod schemas, server queries, actions, search core
    dashboard/              Overview view
    ask/                    Ask MindVault (RAG chat and history)
    sharing/                Token/hash helpers, schemas, queries, actions, share panel/list/public view
    settings/               Settings view, AI settings, embedding status card
    notes/, highlights/, reminders/, recommendations/, rediscovery/, export/  Phase 7 features
  lib/
    ai/                     Phase 4 registry, encryption, vault, adapters, errors, bounded rate limit, schemas
    capture/                Phase 9 pure safe extraction/SSRF policy and server-only pinned-DNS extractor
    enrichment/             Phase 9 registry, strict schema, prompt builder, job client and worker core
    embeddings/             Phase 5 embedding config, adapters, query cache, worker, status/readiness
    auth/                   Server user lookup and safe redirect paths
    supabase/               config, browser client, server client, admin client, public client, proxy helper, public routes
    url.ts, utils.ts, site.ts, search.ts, resource-meta.ts, client-request.ts
  types/                    Domain types
supabase/
  config.jsonc              Local Supabase CLI configuration
  migrations/               Versioned SQL migrations (Phase 4 vault, Phase 5 search/embeddings, Phase 6 RAG, Phase 7 workspace, Phase 8 sharing, corrective hardening, Phase 9 capture/enrichment, duplicate-resource hardening, Phase 11 rediscovery feedback)
  tests/                    pgTAP RLS tests
tests/
  ai-unit.test.mjs          Phase 4 AI unit tests (no network/database/keys)
  ai-flows.test.mjs         Phase 4 vault/RLS integration tests (skipped without test project variables)
  phase5-unit.test.mjs      Phase 5 search/embedding unit tests (no network/database/keys)
  search-flows.test.mjs     Phase 5 search/RLS/worker integration tests (skipped without test project variables)
  auth-flows.test.mjs       Auth flow tests (skipped without test project variables)
  library-unit.test.mjs     URL and tag helper unit tests
  library-flows.test.mjs    Library database and security tests (skipped without test project variables)
  phase7-unit.test.mjs      Phase 7 knowledge workspace unit/SQL tests
  phase8-unit.test.mjs      Phase 8 PWA/sharing/security/performance unit tests
  phase8-flows.test.mjs     Phase 8 live sharing RLS/RPC tests (skipped without test project variables)
  phase9-unit.test.mjs      Phase 9 capture/extraction/enrichment/migration unit and static tests
  phase9-behavior.test.mjs  Phase 9 StrictMode auto-save and mocked action/duplicate-race behavior tests
  phase10-unit.test.mjs     Phase 10 client timeout, mobile navigation, viewport/reliability and responsive wiring tests
  phase11-unit.test.mjs     Phase 11 rediscovery ranking, recommendations, pagination, migration and integration static tests
  phase11-behavior.test.mjs Phase 11 mocked server-action feedback, load-more and related-resource behavior tests
  corrective-unit.test.mjs  Corrective hardening unit tests
public/
  sw.js                     Production service worker (allowlisted static cache + offline fallback)
  icons/                    PWA PNG icons (192, 512, maskable 512, apple-touch 180)
  thumbnails/               Local SVG placeholder covers
```

## Documentation

- [PROJECT_CONTEXT.md](./PROJECT_CONTEXT.md) — vision, architecture, Supabase design, schema, RLS strategy, AI/search/workspace/PWA/sharing/capture architecture, design direction, conventions
- [IMPLEMENTATION_PLAN.md](./IMPLEMENTATION_PLAN.md) — roadmap with Phase 4–11 scope and status
- [PROGRESS.md](./PROGRESS.md) — what each phase delivered, tests executed, remaining setup
