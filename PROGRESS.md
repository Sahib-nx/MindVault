# MindVault — Progress

## Phase 1 — Foundation, design system and application shell ✅ (complete)

- Next.js 16.5 (App Router), React 19.3, TypeScript 6 strict, Tailwind CSS 4 tokens, ESLint 9, Prettier 3.
- Design system primitives in `src/components/ui`; shared components (page header, demo badge/notice, search field, resource card, resource grid, badges, theme toggle, logo).
- Application shell: collapsible sidebar, mobile bottom nav and drawers, top bar.
- Pages: Overview, All Resources, Recently Saved, Favorites, Unread / Unwatched, Currently Learning, Completed, Archive, Collections, Collection detail, Search, Ask MindVault, Settings, error, loading, 404.
- Demo data layer (`mindvault.demo.library.v1`), local SVG thumbnails, create-resource and create-collection dialogs.
- Verified: lint, typecheck, build, HTTP checks on all routes, browser checks of key interactions and mobile layout.

## Phase 2 — Database, authentication and security foundation ✅ (complete)

### Supabase integration

- [x] `@supabase/supabase-js` 2.121 and `@supabase/ssr` 0.12 installed.
- [x] Supabase CLI 3.7 added as a dev dependency; `supabase/config.jsonc` created (`project_id: mindvault`, site URL `http://localhost:3000`, callback redirect URLs, minimum password length 8).
- [x] `.env.example` contains exactly `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY` (blank values).
- [x] `.gitignore` ignores `.env*.local`, `supabase/.temp/`, `.supabase/`.
- [x] Local `.env.local` holds all three keys with the modern formats (`https://…supabase.co`, `sb_publishable_…`, `sb_secret_…`). Values were not printed or copied into any file.
- [x] Remote project reachable: `GET /auth/v1/settings` returned 200 with the publishable key; email provider enabled, signups enabled.

### Client architecture

- [x] `src/lib/supabase/config.ts` — env validation, clear error messages, rejects secret keys in the public variable and publishable/legacy keys in the secret variable.
- [x] `src/lib/supabase/client.ts` — browser client (`client-only`, publishable key).
- [x] `src/lib/supabase/server.ts` — per-request server client (`server-only`, publishable key + cookies).
- [x] `src/lib/supabase/admin.ts` — administrative client (`server-only`, secret key). Used only by the narrow Phase 4 credential vault (`credential-service.ts`) and Phase 5 embedding job RPC client (`embedding-job-client.ts`); see below.
- [x] `src/lib/supabase/proxy.ts` + `src/proxy.ts` — session refresh with `getClaims()`, redirects signed-out users to `/login?next=…`, redirects signed-in users away from auth pages.
- [x] `src/lib/auth/server.ts` — `getCurrentUser()` verifies claims and reads the user's own profile row.

### Migrations created and applied

> The user applied both migrations to the remote Supabase project through the SQL Editor after Phase 2. No new migration was needed in Phase 3.

- [x] `supabase/migrations/20261222001112_initial_schema.sql`
  - Tables: `profiles`, `user_settings`, `collections`, `resources`, `tags`, `resource_collections`, `resource_tags`.
  - Indexes on every ownership, parent, status, favorite and lookup column; unique indexes for tags and join tables.
  - Composite foreign keys so join rows and nested collections must belong to one user.
  - Triggers: `updated_at` on profiles/settings/collections/resources; `on_auth_user_created` creates profile + settings; `collections_enforce_hierarchy` blocks self-parent and cycles.
- [x] `supabase/migrations/20261222003000_rls_policies.sql`
  - RLS enabled on all seven Phase 2 tables.
  - Ownership policies for select/insert/update/delete as appropriate.
  - Join-table policies also verify both parents belong to the caller.
  - Explicit grants: no access for `anon`; only needed operations for `authenticated`; `private` helper functions revoked from API roles.

### Authentication

- [x] `/login` — email + password, show/hide password toggle, validation, loading and disabled states, safe error messages, "Forgot password?" and sign-up links, `next` redirect support, link-error and reset-success notices.
- [x] `/signup` — display name, email, password, confirm password; shows a "check your email" panel when confirmation is required; otherwise signs in.
- [x] `/forgot-password` — reset request with generic response.
- [x] `/reset-password` — set new password from a recovery session.
- [x] `/auth/callback` — exchanges PKCE `code` or verifies `token_hash`, redirects only to safe same-site paths.
- [x] Server actions in `src/features/auth/actions.ts`: `signInAction`, `signUpAction`, `requestPasswordResetAction`, `updatePasswordAction`, `updateProfileAction`, `signOutAction`. All validate with Zod and map provider errors to safe text.
- [x] Protected route group `src/app/(app)/` with server-side session check; separate `(auth)` layout with MindVault brand styling.
- [x] Shell shows the real user in top bar, sidebar and mobile drawers. Top-bar menu has Settings, Reset demo library and Sign out.
- [x] Settings → Account shows the real profile, a working display-name form, and a Sign out button.
- [x] Demo library key `mindvault.demo.library.v1` is preserved and still works; it is not synchronized with Supabase.

### Tests executed in this phase

- [x] `npm run lint` — exit 0.
- [x] `npm run typecheck` — exit 0.
- [x] `npm run build` — exit 0; 19 routes, proxy registered as middleware.
- [x] Production dev server checks (fresh server, 127.0.0.1:3000, `.env.local` loaded):
  - `GET /`, `/resources`, `/collections`, `/settings`, `/ask` → 307 to `/login` (with `next` for sub-pages).
  - `GET /login`, `/signup`, `/forgot-password`, `/reset-password` → 200.
  - `GET /auth/callback` with no params → 307 to `/login?error=link`.
  - `GET /does-not-exist` (signed out) → 307 to `/login?next=…`.
- [x] Browser checks (local Chromium, desktop 1440×900 and mobile 390×844):
  - `/login` dark theme renders brand panel + form card on desktop; single column on mobile; no horizontal overflow (381 ≤ 390).
  - Empty submit shows "Enter your email address." and "Enter your password."
  - Show/hide password toggle switches the input to `type="text"` and changes its label to "Hide password".
  - Sign-in with a non-existent test email and a wrong password reached Supabase Auth and showed the mapped message "Email or password is not correct." No provider details were shown. No user was created and no email was sent.
- [x] `node --test tests/` — 7 auth flow tests discovered and skipped because no dedicated test project variables were set (0 pass, 0 fail, 7 skipped).

### Tests written but NOT executed

- [ ] `supabase/tests/rls_security_test.sql` (35 pgTAP assertions: profile trigger, read isolation, update isolation, cross-user relationships, owner spoofing, tag duplicates, collection hierarchy, anonymous access, cascade). Not executed: no Docker on this machine, so the local Supabase database cannot start. Run with `npm run db:start` then `npm run test:db` on a machine with Docker.
- [ ] `tests/auth-flows.test.mjs` (registration, login, wrong password, logout, cross-user RLS, signed-out access, password reset request). Not executed: needs a dedicated test Supabase project with the migrations applied and `TEST_SUPABASE_URL`, `TEST_SUPABASE_PUBLISHABLE_KEY`, `TEST_SUPABASE_SECRET_KEY` set. Run with `npm run test:auth`.
- [ ] Registration, login, logout and password reset against the real remote project were not run, because that would create accounts and send emails in the user's project.

### Not done (by scope or because of missing setup)

- The migrations were applied to the remote project through the SQL Editor. Applying them with the CLI (`supabase link` + `npm run db:push`) was not run on this machine.
- Supabase Dashboard redirect URLs for the deployed site are not configured (local URLs are documented in README).
- Generated database types (`src/lib/supabase/database.types.ts`) are not created; run `npm run db:types` after linking.
- OAuth providers are not added (kept open for Google sign-in later).
- Demo-to-database migration and real resource CRUD are Phase 3.

### Remaining setup requirements (manual)

1. Apply the two migrations to the remote project (Supabase CLI login + link + `npm run db:push`), or paste them in the SQL editor in order.
2. In Supabase Dashboard → Authentication → URL Configuration: set Site URL to the app URL and add `<app-url>/auth/callback` (and `<app-url>/reset-password`) to Redirect URLs. For local dev add `http://localhost:3000/auth/callback` and `http://127.0.0.1:3000/auth/callback`.
3. Check email templates: the Confirmation and Recovery templates should use `{{ .ConfirmationURL }}` so links return to `/auth/callback`.
4. On a machine with Docker: `npm run db:start`, `npm run test:db` to run the RLS tests; use a dedicated test project for `npm run test:auth`.
5. Optionally run `npm run db:types` to generate typed database definitions.

## Phase 3 — Core bookmarking and resource management ✅ (verified 2026-12-22)

### Data layer

- [x] `src/lib/url.ts` — accepts only `http`/`https` links, keeps `original_url`, normalizes `normalized_url` (lowercase host, default port removed, query and fragment kept), rejects `javascript:`, `data:`, `file:` and malformed links, builds fallback title, infers platform and type.
- [x] `src/features/library/tag-utils.ts` — trims, strips leading `#`, collapses spaces, lowercases and de-duplicates tag names.
- [x] `src/features/library/schemas.ts` — Zod schemas for save, update, favorite, status, delete, collection create/update/delete, filters and list input.
- [x] `src/features/library/errors.ts` — safe messages for network, RLS, duplicate, constraint and not-found errors.
- [x] `src/features/library/queries.ts` (server-only) — filtered/paged `listResources`, `getResourceById`, `getCollections`, `getCollectionsWithCounts`, `getCollectionDetail`, `getTags`, `getOverviewData`. Lists are filtered, sorted and paged in Postgres; only collections and tags load in the layout.
- [x] `src/features/library/actions.ts` (server actions) — `saveResourceAction`, `updateResourceAction`, `toggleFavoriteAction`, `setResourceStatusAction`, `archiveResourceAction`, `restoreResourceAction`, `deleteResourceAction`, `createCollectionAction`, `updateCollectionAction`, `deleteCollectionAction`, `loadResourcesAction`. Every action validates with Zod, gets the user id from `getClaims()`, scopes by `user_id` and relies on RLS and composite FKs. The admin client is not used.
- [x] Tag creation reuses the user's existing tags by normalized name; the unique index on `(user_id, lower(btrim(name)))` is the final guard. Race on insert (`23505`) re-reads the existing tag.
- [x] Duplicate URL check is scoped to the signed-in user through `normalized_url`; no global uniqueness is assumed.
- [x] Collection ownership is checked before linking; nested collections use `parent_collection_id`; the database trigger blocks self-parent and cycles; the edit dialog hides self and descendants.
- [x] Deleting a collection keeps its resources and moves children to the top level; deleting a resource cascades its links.
- [x] No schema migration was needed. Statuses used: `unread`, `learning` (in progress), `completed`, `archived`. Progress is derived (100 for completed, 0 otherwise) because the schema has no progress column.

### UI

- [x] `LibraryProvider` now holds only dialog state, the collections/tags lists from the layout and recent searches in `localStorage` (`mindvault.recent-searches.v1`). No demo data or `mindvault.demo.library.v1` access.
- [x] Save dialog: link required, optional title/description/type/collection/tags, pending state, duplicate panel with links to view/edit the existing resource or open the original, safe errors, refresh after save.
- [x] Resource card: detail link, original URL, favorite, statuses, archive/restore, delete with confirmation dialog, multi-collection label.
- [x] Resource detail page `/resources/[id]` and edit dialog (title, description, type, status, favorite, collections checkboxes, tags add/remove). Quick favorite, archive/restore and delete with confirmation.
- [x] Collections page with resource counts; collection detail with sub-collections, parent link, edit dialog, delete confirmation and resource list locked to the collection; create dialog supports a parent collection.
- [x] Resource pages (`/resources`, `/recently-saved`, `/favorites`, `/unread`, `/learning`, `/completed`, `/archive`) converted to server components with `ResourceBrowser` (server-side search, type/collection/tag filters, sort, grid/list, loading skeleton, Load more).
- [x] `/search` uses server-side keyword search and filters (type, collection, tag, favorite, status, sort) with URL sync, recent searches and tag suggestions.
- [x] Overview uses server-side counts and preview lists; text and badges no longer mention demo data.
- [x] Settings and top bar no longer offer "Reset demo library"; demo indicators removed from authenticated views.
- [x] `src/data/` demo seed files removed; `src/lib/search.ts` kept as a pure helper without demo imports.
- [x] Version 0.3.0, Phase 3 wording in `site.ts` and Settings.

### Tests executed in this phase

- [x] `npm run lint` — exit 0.
- [x] `npm run typecheck` — exit 0.
- [x] `npm run format:check` — exit 0 (also formatted `supabase/config.jsonc`).
- [x] `npm run build` — exit 0; 21 routes including `/resources/[id]` and server-side `/collections/[id]`; proxy registered.
- [x] `node --test tests/` — 20 tests found: **6 unit tests pass, 0 fail**; 14 integration tests skipped (7 auth, 7 library) because `TEST_SUPABASE_*` variables are not set.
- [x] Live signed-in verification on 127.0.0.1:3000 with `test-phase3@example.com` (2026-12-22): sign in, save, refresh persistence, sign out and sign back in, edit details, create collection and assign resource, add/remove tags, favorite toggle, status change, archive/restore, delete, library/search/collection pages, mobile navigation present. No demo data written to `localStorage` (`mindvault.demo.library.v1` absent after navigation). Cross-account reads blocked by RLS (integration tests).
- [x] Production server checks on 127.0.0.1:3000 (`PORT=3000 npm run start`, since the desktop environment sets `PORT=56335`):
  - Signed-out `/`, `/resources`, `/collections`, `/settings`, `/search`, `/resources/not-a-uuid`, `/collections/not-a-uuid`, `/does-not-exist` → 307 to `/login` (with `next` for sub-pages).
  - `/login`, `/signup` → 200.
  - No server errors in the log.

### Tests written but NOT executed

- [x] `tests/library-flows.test.mjs` — 7 tests run against the project's Supabase instance on 2026-12-22 with `TEST_SUPABASE_*` set: all passed (resource CRUD, duplicate per user, collection nesting/cycle/delete, tag reuse, cross-user denial, ownership spoofing, cross-user link denial).
- [x] `tests/auth-flows.test.mjs` — 7 tests run: 6 passed (registration, login, wrong password, logout, cross-user RLS, signed-out access); 1 failed: password reset request (`email_address_invalid` because Supabase hosted Auth blocks example/test domains for email sending).
- [ ] `supabase/tests/rls_security_test.sql` — still not run; no Docker on this machine.
- [x] Authenticated UI flows (save, refresh, sign out/in, edit, collections, tags, favorite, status, archive/restore, delete, mobile layout) and the server actions against the live remote database were exercised end to end with `test-phase3@example.com` on 2026-12-22. The test resource and collection were deleted afterwards.

### Known limitations

- Automatic URL metadata extraction, thumbnails and demo-to-database migration are not part of approved Phase 3; they remain planned for a later phase.
- No reading-progress percentage: the schema has no column for it. Status `learning` is shown as "In progress"; progress is derived from status.
- Keyword search matches title, description and `original_url`. Tags and collections are reachable through filters.
- `src/lib/supabase/database.types.ts` is still not generated; clients are untyped.
- `user_settings` theme sync is not connected to the UI. (AI provider/model preferences were added and synced in Phase 4.)

## Phase 4 — Secure BYOK AI provider integration ✅ (complete in code, 2026-12-22)

### Scope and provider defaults

- [x] Phase 4 implemented secure BYOK AI provider integration only. Ask MindVault chat/streaming/history/citations, summaries, tags/categorization, metadata extraction, embeddings/vector/semantic/hybrid/RAG, recommendations and background AI remain out of scope.
- [x] Google Gemini: display **Gemini 3.5 Flash-Lite**, model ID `gemini-3.5-flash-lite`, official `@google/genai@^3.12.0` SDK, Interactions API (`thinking_level: "minimal"`, `max_output_tokens`, `store: false`, `stream: false`), 15 s timeout. `store: false` is forced in the adapter's shared request helper so connection tests, generic generation and future calls cannot omit or override it.
- [x] NVIDIA Nemotron: display **Nemotron 3.5 Lightning**, model ID `nvidia/nemotron-3.5-lightning-30b-a3b`, fixed endpoint `https://integrate.api.nvidia.com/v1/chat/completions`, OpenAI-compatible JSON request with `stream: false` and `chat_template_kwargs: { enable_thinking: false }`, 15 s `AbortController` timeout.
- [x] Providers independently configurable: one encrypted credential row per `(user_id, provider)`, separate save/update/remove/test controls, active provider/model preference.

### Architecture and security

- [x] `src/lib/ai/types.ts`, `registry.ts`, `encryption.ts`, `credential-vault.ts`, `credential-service.ts`, `provider-interface.ts`, `provider-factory.ts`, `providers/gemini.ts`, `providers/nvidia.ts`, `ai-service-core.ts`, `ai-service.ts`, `errors.ts`, `rate-limit.ts`, `schemas.ts`, `settings-summary.ts`.
- [x] AES-256-GCM encryption with `AI_CREDENTIALS_ENCRYPTION_KEY` (standard Base64 of exactly 32 random bytes), fresh random 96-bit IV per encryption, 128-bit auth tag, AAD bound to `user_id` + `provider`, authenticated decryption, version field, fail closed on missing/invalid key or tampered/mismatched ciphertext.
- [x] Plaintext keys are never stored, returned to the browser, logged or placed in error messages. Settings summary includes only provider metadata, configured state, status and timestamps.
- [x] Migration `supabase/migrations/20261222010000_phase4_ai_credentials.sql`: creates `public.user_ai_credentials`, enables RLS with no policies, revokes all privileges on the vault table from `public`/`anon`/`authenticated`/`service_role`, grants only select/insert/update/delete to `service_role`, adds `user_settings.preferred_ai_model`, and reuses `private.set_updated_at()`. Existing table policies/grants are untouched.
- [x] Credential vault admin client isolation hardened: `src/lib/supabase/admin.ts` (`server-only`) builds each client from `SUPABASE_SECRET_KEY` through the pure `src/lib/supabase/admin-client.ts` options helper with `persistSession: false`, `autoRefreshToken: false`, `detectSessionInUrl: false`, empty global headers, and no user access token. Only `credential-service.ts` (and, from Phase 5, `src/lib/embeddings/embedding-job-client.ts` for service-role-only worker RPCs) imports `admin.ts`; ordinary app operations stay on the user-scoped publishable-key client.
- [x] Credential vault uses the admin client only in `src/lib/ai/credential-service.ts`, always filtered by the verified `supabase.auth.getClaims()` user id. Ordinary settings and library operations stay on the user-scoped RLS client.
- [x] Connection test contacts the real provider with a minimal prompt. Failures update only `validation_status` and `last_tested_at`; the encrypted credential is never deleted. Local credential/encryption errors are not recorded as provider failures.
- [x] Strict Zod schemas reject client-supplied user ids, endpoints and unknown fields; provider/model allowlist validation; fixed endpoints; normalized safe errors; basic in-memory rate limits (tests 5/min per user+provider, generation 10/min, settings mutations 10–30/min).
- [x] Generic server-side text generation exists (`generateTextForUser`) but is not wired to any UI. No AI enrichment on save and no app-shell dependency.
- [x] `.env.example` adds only `AI_CREDENTIALS_ENCRYPTION_KEY=`; Supabase variables unchanged; no provider API keys as environment variables.
- [x] Outdated comments/docs refreshed: `src/lib/supabase/admin.ts`, `ask-view.tsx`, `settings-view.tsx`, `site.ts` (version 0.4.0), README, PROJECT_CONTEXT, IMPLEMENTATION_PLAN, PHASE4_HANDOFF.

### UI

- [x] `src/features/settings/ai-providers-panel.tsx` — provider cards with configured/test badges, status, last successful test timestamp, last attempt timestamp, API key save/replace form, test connection, remove with confirmation dialog, key-page links and quota/billing disclaimer.
- [x] Active provider and model selectors write `user_settings.preferred_ai_provider` and `preferred_ai_model` through RLS-scoped settings actions. Switching provider resets an invalid model to the provider default; keeping the same provider preserves a valid selection.
- [x] Setup notices for missing Phase 4 migration and missing/invalid encryption key keep the page usable and disable key actions.
- [x] Ask MindVault remains a non-connected placeholder and makes no model calls.

### Tests executed in this phase

- [x] `npm run format:check` — exit 0.
- [x] `npm run lint` — exit 0, no warnings/errors.
- [x] `npm run typecheck` — exit 0.
- [x] `npm run build` — exit 0; production build succeeds with all routes.
- [x] `npm test` (runs `node --import tsx --test tests/`) — **57 tests: 41 pass, 0 fail, 16 skipped**. Passing: 6 library unit tests + 35 Phase 4 AI unit tests (`tests/ai-unit.test.mjs`) covering encryption, key parsing, registry/defaults, schemas, normalized errors, mocked Gemini/NVIDIA adapters (including Gemini `store: false` on every Interactions request), admin client isolation and server-only vault import boundary, migration invariants, vault security (encrypt-before-store, per-user filtering, copied-row rejection, fail-closed keys, no deletion on failed tests), service core, rate limits and settings summary/preferences. Skipped: 7 auth, 7 library and 2 Phase 4 AI integration tests (`tests/ai-flows.test.mjs`) because `TEST_SUPABASE_*` is not set. Skipped tests are **not** claimed as passed.
- [x] Dev route checks on the existing dev server (`http://localhost:3001`, 2026-12-22):
  - Signed-out `/`, `/resources`, `/collections`, `/settings`, `/search`, `/ask`, `/resources/not-a-uuid`, `/collections/not-a-uuid`, `/does-not-exist` → 307 to `/login` (with `next` for sub-pages).
  - `/login`, `/signup`, `/forgot-password`, `/reset-password` → 200.
  - `/auth/callback` with no params → 307 to `/login?error=link`.
- [x] Safe signed-in browser check with a temporary `@example.test` user (created through the Supabase admin API and deleted afterwards; no real credentials involved):
  - Settings → AI Providers renders both provider cards with exact defaults (`Gemini 3.5 Flash-Lite` / `gemini-3.5-flash-lite`, `Nemotron 3.5 Lightning` / `nvidia/nemotron-3.5-lightning-30b-a3b`), configured/not-configured and status/timestamp fields, key links and quota/billing disclaimer.
  - Because the Phase 4 migration is not applied to the remote project and `AI_CREDENTIALS_ENCRYPTION_KEY` is missing in local `.env.local`, the page correctly shows both setup notices and disables active provider/model selectors, API key inputs and save/test/remove buttons.
  - Ask MindVault still shows the non-connected placeholder; no model call is made.
  - Only browser console error observed was the existing `favicon.ico` 404; no page or server errors.

### Tests written but NOT executed

- [ ] `tests/ai-flows.test.mjs` — 2 integration tests: (1) `anon` and `authenticated` clients cannot select/insert/update/delete `user_ai_credentials`, service role can, one row per user/provider, second provider independent, delete filtered by user/provider; (2) AI preferences via RLS-scoped `user_settings`, cross-user update filtered, spoofed insert rejected. Not run: `TEST_SUPABASE_*` is not set and the Phase 4 migration is not applied to a test project. Run `npm test` against a dedicated test project with the Phase 4 migration applied.
- [ ] `supabase/tests/rls_security_test.sql` — still not run; no Docker on this machine.
- [ ] Live provider connection tests against Google Gemini and NVIDIA Nemotron — not run: no real provider keys are available in this workspace, the remote migration is not applied, and `AI_CREDENTIALS_ENCRYPTION_KEY` is not set locally. The adapters are covered by mocked unit tests only. Save/test/remove UI with real keys remains pending these manual setup steps.

### Remaining setup requirements (manual)

1. Apply `supabase/migrations/20261222010000_phase4_ai_credentials.sql` to the remote Supabase project (Dashboard **SQL Editor** → paste the file → **Run**, or `npm run db:push` after linking). **Not applied automatically.**
2. Generate `AI_CREDENTIALS_ENCRYPTION_KEY` (`node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`), add it to `.env.local` or the deployment's server environment, and restart the app. Never add `NEXT_PUBLIC_` or commit it.
3. Sign in, open **Settings → AI Providers**, save a real Gemini and/or NVIDIA key, and run **Test connection** for each. Live provider requests are made only on this explicit action.
4. Optional: run `npm test` with `TEST_SUPABASE_*` pointing at a dedicated test project that has the Phase 4 migration applied to execute `tests/ai-flows.test.mjs`.

### Known limitations

- Phase 4 does not include Ask MindVault chat, streaming, conversation history or citations; those remain planned for a later phase.
- `AI_CREDENTIALS_ENCRYPTION_KEY` is not configured in local `.env.local`; remote migration is pending; no live provider test has run yet.
- The rate limiter is in-memory per server instance (basic guard); multi-instance deployments need a shared limiter later.
- Provider/model registry currently exposes only the two verified models (one per provider). Adding models requires a registry entry and adapter review.
- Generated database types are still not committed; clients remain untyped.
- Integration tests and pgTAP tests remain skipped/not run in this workspace, as described above.

## Phase 5 — Keyword, semantic and hybrid search ✅ (complete in code, 2026-12-22)

### Scope and embedding contract

- [x] Phase 5 delivers keyword, semantic and hybrid search with pgvector, durable background embedding jobs, embedding status in Settings and an upgraded `/search` experience. Ask MindVault chat, metadata extraction/scraping, relevance explanations/snippets/grouping and search analytics are out of scope.
- [x] Verified embedding contract, independent from Phase 4 text generation: provider `google_gemini`, model `gemini-embedding-001`, embedding version `1`, 768 dimensions, document task `RETRIEVAL_DOCUMENT`, query task `RETRIEVAL_QUERY`, cosine distance `<=>` with an HNSW cosine index, SDK call `models.embedContent({ model, contents, config: { taskType, outputDimensionality } })` via `@google/genai`.
- [x] Embedding configuration lives in `src/lib/embeddings/config.ts` and `types.ts`; Phase 4 generation defaults (`gemini-3.5-flash-lite`, `nvidia/nemotron-3.5-lightning-30b-a3b`), adapters, settings and credential storage are unchanged.
- [x] Reuses the user's encrypted Google Gemini BYOK credential through the Phase 4 credential service. Phase 5 shipped the Gemini space only; Phase 6 adds the verified NVIDIA space and links embeddings to the single active provider. No provider keys are environment variables.
- [x] Only stored metadata is embedded: title, description, type, platform, original URL, tag names and collection names (truncated to 6000 characters). MindVault never fetches, scrapes or sends external page content.

### Architecture and security

- [x] `src/lib/embeddings/`: `types.ts`, `config.ts`, `provider-interface.ts`, `providers/gemini.ts` (768 finite values, 15 s timeout, safe `AIError` mapping, only `models.embedContent`), `provider-factory.ts`, `vector.ts`, `query-cache.ts` (bounded 128 entries, 5-minute TTL, SHA-256 key including verified user id/provider/model/version/query), `readiness.ts`, `status-utils.ts`, `embedding-service.ts`, `embedding-job-client.ts`, `embedding-worker-core.ts`, `embedding-worker.ts`.
- [x] Migration `supabase/migrations/20261222012000_phase5_search_embeddings.sql` (not applied remotely): `create schema if not exists extensions`, pgvector in `extensions`, trigger-maintained `resource_search_index` (`tsvector` weights title/tags A, collections B, description C, URL/type/platform D; GIN index; triggers on resource changes and tag/collection link/rename changes), `resource_embeddings` (unique resource/provider/model/version, `pending`/`ready`/`failed`, `vector(768)`, `dimensions`, `content_hash`, `failure_code`, check constraint, owner/model/version/status index, HNSW cosine index), `embedding_jobs` (unique resource/provider/model/version, `queued`/`processing`/`completed`/`failed`, attempts/max attempts, `available_at`, lock fields/token/expiry, safe error codes), one-time backfill with no provider calls.
- [x] Migration repair (2026-12-22): the inline `attempts >= 0` CHECK was auto-named `embedding_jobs_attempts_check`, colliding with the explicit `attempts <= max_attempts` constraint in the same `CREATE TABLE` (`42710`). Inline checks now have explicit non-colliding names, and a guarded `DO` block adds the cross-column constraint only when absent, verifies an existing definition, and raises on an unexpected one. Tables/indexes use `if not exists`, triggers are replaced, and functions use `create or replace`, so the file can be re-run after a partial apply.
- [x] Attempts-guard repair (2026-12-22): the guard's regex normalizer dropped `_` (keep-set `[^a-z0-9<>=]`), so the valid `CHECK ((attempts <= max_attempts))` normalized to `checkattempts<=maxattempts` and was rejected. The guard now uses `private.is_attempts_limit_constraint(text)` with literal `translate`/`replace` normalization that preserves underscores, strips formatting/quotes/casts/qualification/`NOT VALID`/`NO INHERIT`, and accepts either operand order. It creates the constraint only when missing and raises a clear error for genuinely different definitions without dropping or replacing them.
- [x] Worker RPCs: `claim_embedding_jobs` (bounded, user-scoped, `FOR UPDATE SKIP LOCKED`, 5-minute lock expiry, bounded stale-lock recovery), `complete_embedding_job` (lock-token and content-hash fencing; re-queues changed content), `fail_embedding_job` (retryable backoff 30 s × attempt capped at 300 s; non-retryable credential/config/request errors fail immediately), `enqueue_embedding_jobs_for_model` (service-role-only model backfill helper). All security-definer functions use `set search_path = ''`.
- [x] Search/status RPCs: `search_resources_keyword`, `search_resources_semantic`, `search_resources_hybrid`, `get_my_embedding_status`, `retry_failed_embedding_jobs_for_me`. Authenticated-only; derive identity from `auth.uid()`; return only resource ids, scores and aggregate counts — never vectors, embedded text, job payloads or other users' rows. `status = "all"` means active (non-archived) resources.
- [x] All three new tables have RLS enabled with no policies and all privileges revoked from `public`, `anon`, `authenticated` and `service_role`; only the RPCs are granted (search/status to `authenticated`, worker RPCs to `service_role`). `admin.ts` is imported only by `credential-service.ts` and the narrow `embedding-job-client.ts` (which only calls the three worker RPCs and passes a user id from the verified session); all are `server-only`.
- [x] Background pipeline: saving/updating resources, tag/collection changes and saving a Gemini key trigger best-effort Next.js `after()` processing; save/update actions never await embedding providers. Durable state remains in Postgres. If the user has no Gemini key or `AI_CREDENTIALS_ENCRYPTION_KEY` is missing/invalid, jobs stay queued rather than failing. Saving a Gemini key re-queues failed jobs via a user-scoped DB RPC then schedules processing.
- [x] Query embedding cache and rate limiter (60/min per user) are server-only and in-memory per instance; no plaintext query text is retained in the cache keys.

### Search behaviour and UI

- [x] `src/features/search/`: `types.ts`, `params.ts` (URL parsing/building, dates, `SEARCH_MODE_COOKIE`), `schemas.ts` (strict Zod), `search-core.ts` (pure keyword/semantic/hybrid orchestration, degradation, RPC row parsing/dedupe, hydration order), `queries.ts` (server RPC client, hydration via `getResourcesByIds`, legacy fallback when Phase 5 RPCs are missing), `actions.ts` (search, process pending, retry failed actions with auth/validation/rate limits), `search-view.tsx`, and `src/app/(app)/search/page.tsx`.
- [x] Keyword mode: safe tokenization (up to 10 alphanumeric tokens, 200-character cap, prefix `token:*`, AND), no raw tsquery syntax, `ts_rank_cd`, filters (type, collection, tag, favorite, status, saved-from/to UTC dates, sort relevance/newest/oldest/updated/title), deterministic pagination.
- [x] Semantic mode: exact cosine similarity over the caller's ready embeddings for the active provider/model/version (indexed by owner/model/version/status) for deterministic totals/pagination, same filters/sort; hydration in one RLS-scoped query. Hybrid mode: RRF `k = 60` over bounded top-100 keyword and semantic candidates, full outer join dedupe by resource id, deterministic tie-breakers, keyword-only degradation without a query embedding.
- [x] Graceful degradation: semantic/hybrid fall back to keyword with safe notices for missing migration, missing encryption, missing Gemini key, no ready embeddings, pending/failed partial coverage or query embedding failure; keyword falls back to the Phase 3 RLS query before the Phase 5 migration. Keyword mode never calls the embedding provider; empty queries make no search/provider call.
- [x] `/search` UI: explicit Keyword/Semantic/Hybrid selector with descriptions, embedding contract/status strip, filters, favorites-only, grid/list, clear filters, Enter + 350 ms debounce + clear, loading skeleton, result count, notices with contextual actions, empty/error/load-more-error states with retry, Load more (24/page, client dedupe), recent searches and tag suggestions. URL is canonical, synced with back/forward; stale/extra params sanitized; mode persists in `localStorage` (`mindvault.search.mode.v1`) and `mindvault_search_mode` cookie so the server renders the first search with the remembered mode without a duplicate embedding call.
- [x] Settings: `src/features/settings/embedding-status-card.tsx` wired into `settings/page.tsx` and `settings-view.tsx`, showing provider/model/dimensions/version, key/encryption readiness, ready/pending/failed counts, availability explanation and Process pending / Retry failed / Open search actions; AI providers panel refreshes embedding summary after key save/remove. Phase 4 generation controls unchanged.
- [x] `ask-view.tsx`, `site.ts`, `package.json` (version `0.5.0`), `types/index.ts` and `lib/search.ts` comments updated; Ask MindVault remains a non-connected placeholder with no model calls.

### Tests executed in this phase

- [x] `npm run format:check` — exit 0 (verified in final Phase 5 check).
- [x] `npm run lint` — exit 0, no warnings/errors.
- [x] `npm run typecheck` — exit 0.
- [x] `npm run build` — exit 0; production build succeeds with all routes.
- [x] `npm test` — **90 tests: 71 pass, 0 fail, 19 skipped**. Passing: 6 library unit tests, 35 Phase 4 AI unit tests and 30 Phase 5 search/embedding unit tests (`tests/phase5-unit.test.mjs`: URL/schema validation, embedding contract/independence, availability/degradation, cache/vector validation, mocked Gemini embedding adapter, worker core lock/retry/requeue/safe failure handling, search orchestration and legacy fallback, migration re-runnability/constraint invariants, attempts-guard normalization, server-only boundaries and UI wiring). Skipped: 7 auth, 7 library, 2 Phase 4 AI and 3 Phase 5 search integration tests because `TEST_SUPABASE_*` is not set. Skipped tests are **not** claimed as passed.
- [x] Phase 4 defaults/regression checks covered in `tests/ai-unit.test.mjs` and `tests/phase5-unit.test.mjs` (generation models unchanged, Gemini `store: false`, admin client isolation, server-only import boundaries).

### Tests written but NOT executed

- [ ] `tests/search-flows.test.mjs` — 3 integration/security tests: keyword search over metadata/tags/collections with filters/dates/sorting and malformed-query safety; semantic/hybrid ranking, deduplication, degradation without a query embedding, embedding status and re-queue-on-edit/no-re-embed-on-status; table/worker-RPC access denial for browser roles, lock-token fencing and status shape. Not run: `TEST_SUPABASE_*` is not set and no dedicated test project has all migrations through Phase 5 applied (including pgvector). Uses deterministic fake vectors through service-role RPCs; no provider calls.
- [ ] `supabase/tests/phase5_attempts_guard_test.sql` — pgTAP: accepts the intended/reversed/cast/`NOT VALID` definitions, rejects strict/opposite/equality/compound definitions, asserts one installed attempts constraint, drops the constraint inside the rolled-back transaction and re-runs the migration to prove it is recreated, then re-runs again to prove no duplicate constraints or tables. Not run: no Docker on this machine.
- [ ] `supabase/tests/rls_security_test.sql` — still not run; no Docker on this machine.
- [ ] Live Gemini embedding calls, background worker processing and semantic/hybrid search against real embeddings — not run: no real Gemini key is available in this workspace, the Phase 4/5 migrations are not applied remotely and `AI_CREDENTIALS_ENCRYPTION_KEY` is not set locally. Adapters and worker/search core are covered by mocked unit tests only.

### Remaining setup requirements (manual)

1. Apply `supabase/migrations/20261222010000_phase4_ai_credentials.sql` and then `supabase/migrations/20261222012000_phase5_search_embeddings.sql` to the remote Supabase project (Dashboard **SQL Editor** → paste each file → **Run**, or `npm run db:push` after linking). **Not applied automatically.** Phase 5 installs `vector` in the `extensions` schema; enable it from Database → Extensions first if the project restricts extensions.
2. Generate `AI_CREDENTIALS_ENCRYPTION_KEY` (32 random bytes, standard Base64), add it to the server environment and restart.
3. Sign in, save a real Google Gemini key in **Settings → AI Providers**, then click **Process pending** in Settings or `/search` (or save a resource) to run the durable embedding worker. Verify ready/pending/failed counts and try Semantic and Hybrid search. Only metadata stored in MindVault is embedded.
4. Optional: run integration tests against a **separate dedicated Supabase test project** with all migrations through Phase 5 applied (including pgvector) and `TEST_SUPABASE_*` set. Never point tests at production.

### Known limitations

- Semantic search computes exact cosine similarity over the caller's own ready embeddings for deterministic totals/pagination; HNSW supports approximate top-K ordering where the planner uses it (e.g. the hybrid candidate subquery). HNSW is approximate (recall depends on `hnsw.ef_search`/graph quality), consumes memory and adds write cost; after bulk imports/backfills verify recall and allow index maintenance.
- The vector column is fixed at `vector(768)`; a model with different dimensions requires a new migration, not just a config change. Embedding rows and jobs are keyed by model/version so future models can coexist; `enqueue_embedding_jobs_for_model` is a service-role-only backfill helper.
- Phase 5 shipped Gemini embeddings only; Phase 6 adds verified NVIDIA embeddings (`nvidia/nemotron-3.5-embed-1b`) and makes the embedding space follow the active provider. Semantic availability now needs the active provider's key, not specifically a Gemini key.
- The query embedding cache and rate limiter are in-memory per server instance; multi-instance deployments need shared storage.
- `AI_CREDENTIALS_ENCRYPTION_KEY` is not configured in local `.env.local`; Phase 4/5 migrations are pending; no live embedding/provider call has run yet.
- Generated database types are still not committed; clients remain untyped. Integration and pgTAP tests remain skipped/not run in this workspace, as described above.

## Phase 6 — Ask MindVault (RAG) and provider-linked embeddings ✅ (complete in code, 2026-12-22)

### Provider-linked embedding architecture

- [x] One active provider in **Settings → AI Providers** drives both answer generation and embeddings. No second embedding selector and no silent cross-provider fallback.
- [x] Gemini: `gemini-3.5-flash-lite` + `gemini-embedding-001`, `RETRIEVAL_DOCUMENT`/`RETRIEVAL_QUERY`, v1, 768 dims. NVIDIA: `nvidia/nemotron-3.5-lightning-30b-a3b` + `nvidia/nemotron-3.5-embed-1b`, `passage`/`query`, v1, 768 dims.
- [x] No implicit provider default: a missing settings row or NULL `preferred_ai_provider` means no active AI provider. The Phase 6 trigger helper refreshes the keyword document only and queues no embedding job, and `claim_embedding_jobs` returns no rows for a user-scoped claim without a provider. Keyword search still works.
- [x] `src/lib/embeddings/registry.ts` — `EMBEDDING_CONFIGS`, `getEmbeddingConfigForProvider`, `findEmbeddingConfigForProvider`. `src/lib/embeddings/settings.ts` — `withActiveEmbeddingConfig`. `loadActiveEmbeddingContext` in `embedding-service.ts` reads `user_settings.preferred_ai_provider` through the RLS client and is the single resolver used by status, query embeddings, search and Ask.
- [x] `EmbeddingSettingsSummary` now carries `activeProvider`, display names, answer model, the active `config` (nullable), the per-space status, credential presence for that provider and encryption readiness. `readiness.ts` gained `no_active_provider` and `incompatible_embeddings` states and names the active provider/model.
- [x] `getQueryEmbeddingForUser(userId, query, config)` embeds with the active provider's model and that provider's encrypted key; the cache key includes provider/model/version. `search-core.ts` takes the config from the resolved summary and never uses a hard-coded provider.

### NVIDIA embedding verification and adapter

- [x] Verified against the NVIDIA hosted API reference and catalog: `POST https://integrate.api.nvidia.com/v1/embeddings`, hosted model id `nvidia/nemotron-3.5-embed-1b` (the model card's `nvidia/Nemotron-3.5-Embed-1B-BF16` is the NIM/Hugging Face name), required `input_type` (`passage` for documents, `query` for questions), `dimensions` 128–2048 (native 2048; MindVault requests 768), `encoding_format`/`embedding_type` `float`, `modality` `text`, `truncate` `END`; response `data[0].embedding` is a float array.
- [x] `src/lib/embeddings/providers/nvidia.ts` — fixed endpoint, bearer key from the server, 15 s timeout, strict 768-value validation and safe `AIError` mapping. Registered in `provider-factory.ts`.
- [x] The worker core resolves the adapter and encrypted credential from each job's own provider, so Gemini jobs never call NVIDIA and vice versa. Job rows keep provider/model/version/dimensions, and the completion path still checks all four plus lock token and content hash.

### Database

- [x] Migration `supabase/migrations/20261222013000_phase6_ask_rag.sql` (created, **not applied**): provider checks on `resource_embeddings` and `embedding_jobs` widened to `('google_gemini', 'nvidia_nemotron')`; `queue_embedding_for_resource` and `enqueue_embedding_jobs_for_model` accept both; new authenticated `enqueue_my_embedding_jobs(p_provider, p_model, p_embedding_version, p_dimensions)` scopes to `auth.uid()` and queues only the caller's resources without duplicates; `ai_conversations` and `ai_messages` with FKs, cascades, indexes, RLS, owner-only policies and authenticated-only grants (service-role access revoked).
- [x] Stored dimensionality stays 768 because both spaces are requested at 768. No vectors are migrated or deleted; old-provider rows remain and are excluded by provider/model/version filters in the Phase 5 search RPCs.

### Provider switching

- [x] `setActiveAiProviderAction` still resolves the provider default model, then queues re-embedding for the new space with `enqueue_my_embedding_jobs` and schedules a best-effort worker batch via `after()`. Switching back does the same in reverse. Failures are non-fatal: the preference is saved and jobs re-queue later.
- [x] The embedding status card and `/search` strip now show the active provider and its embedding model, with per-space ready/pending/failed counts, so migration progress is visible.

### Ask MindVault (RAG)

- [x] `src/lib/ask/`: `types.ts` (safe client shapes), `schemas.ts` (strict Zod question/rename schemas; rejects provider/model/endpoint fields), `rag-core.ts` (source selection/dedupe, 6-source and 1200-character bounds, fenced untrusted context, system instruction, citation extraction/validation, title helper), `repository.ts` (server-only conversation/message CRUD, owner-filtered, server-only import).
- [x] `src/lib/ask/answer-core.ts` — retrieval → bounded context → grounded generation → citations; returns an honest "not found" answer **without calling the model** when nothing is retrieved.
- [x] `src/features/ask/service.ts` — resolves the active provider/model from `loadAISettingsSummary`, reuses Phase 5 `searchResourcesForUser` in hybrid mode with the active embedding summary, and calls `generateTextForUser` with 1200 max output tokens.
- [x] `POST /api/ask` (`src/app/api/ask/route.ts`, Node runtime) — `getClaims()` identity, strict schema, conversation create/verify, retrieval/generation, user + assistant message persistence, provider/model update, safe JSON errors (401/400/404/429/502). Accepts no provider, model, endpoint or key from the client.
- [x] `/ask` UI (`src/features/ask/ask-view.tsx`, `src/app/(app)/ask/page.tsx`): provider/answer/embedding banner, conversation sidebar with new/rename/delete (RLS-backed), message bubbles, citation cards linking to `/resources/[id]` and the original URL, multiline composer (Enter sends, Shift+Enter newline), Stop button that aborts the request, thinking indicator, five suggested questions, empty/error/retry states, mobile history toggle and dark/light styling from existing tokens.
- [x] Grounding: the system instruction forbids outside claims and invented titles/URLs/quotes, requires saying when sources are insufficient, and states that only stored metadata was available (pages/videos/PDFs were not read). Source text is fenced and treated as untrusted data, so prompt injection inside a saved description cannot change the rules.

### Security

- [x] Provider identity comes only from the user's own settings row read through the RLS client; credentials come only from the encrypted vault, filtered by the verified user id; no key, vector, prompt or raw provider error reaches the browser or logs.
- [x] Conversation tables are owner-only through RLS and policy checks that join the parent conversation; the admin client is not used for conversations. Route inputs are strict Zod objects. Request limits: AI generation rate limit already applies (10/min) plus Ask rename/delete limits; provider calls keep the fixed endpoints and 15 s timeouts.

### Tests

- [x] `npm run format:check` — exit 0.
- [x] `npm run lint` — exit 0.
- [x] `npm run typecheck` — exit 0.
- [x] `npm run build` — exit 0; `/api/ask` and `/ask` build as dynamic routes.
- [x] `npm test` — **112 tests: 91 pass, 0 fail, 21 skipped**. New: `tests/phase6-unit.test.mjs` (21 tests: provider→answer+embedding resolution for both providers, one-space-per-provider invariant, NVIDIA adapter request/response contract and error mapping, active-provider search wiring, provider-switch re-queue, Phase 6 migration security invariants, RAG source bounds/fencing, citation extraction and fallback, honest empty-library answer, safe provider failure, strict Ask schemas, route/UI secret boundaries, Phase 1–5 regression checks). Phase 5 expectations were updated for provider-linked resolution. Skipped: 7 auth, 7 library, 2 Phase 4, 3 Phase 5 search and 2 Phase 6 Ask integration tests because `TEST_SUPABASE_*` is not set.
- [x] Dev route checks on the existing server: `/login` 200; `/ask` and `/search` 307 to `/login` when signed out; `POST /api/ask` signed out is redirected by the proxy, so no unauthenticated answer ran.

### Tests written but NOT executed

- [ ] `tests/ask-flows.test.mjs` — 2 integration tests: conversation/message owner-only access, cross-user block, cascade delete, anon denial; provider-space separation with fake vectors, re-queue on switch, per-space status and `enqueue_my_embedding_jobs` grants. Not run: no `TEST_SUPABASE_*` and no dedicated project with the Phase 6 migration.
- [ ] Live Ask answers, cited-answer quality, Stop behaviour, provider-switch re-embedding, and live NVIDIA embedding calls — not run: Phase 6 migration is not applied remotely and live provider calls were not made in this workspace.

### Remaining setup (manual)

1. Apply `supabase/migrations/20261222013000_phase6_ask_rag.sql` in the Supabase SQL Editor (or `npm run db:push`). It is safe to re-run and does not touch Phase 4 data.
2. Ensure `AI_CREDENTIALS_ENCRYPTION_KEY` is set and at least one provider key is saved and tested.
3. Select the active provider, save a resource (or **Process pending**), then open `/ask` and ask a question. Check citations, conversation history, rename/delete and the provider banner.
4. Switch the active provider and watch the embedding card progress while the new space fills; confirm Ask/search answers do not mix spaces.

### Known limitations

- Generation is non-streaming; the Stop button aborts the HTTP request, but tokens are not streamed as they are produced.
- Ask accuracy depends on stored resource metadata (title, description, type, platform, URL, tags, collections), not page/video/PDF content.
- Live behaviour (answers, citations, re-embedding on switch) is unverified because the Phase 6 migration is not applied remotely.

## Phase 7 — Productivity, knowledge management and personal library intelligence ✅ (complete in code, 2026-12-22)

### Database

- [x] `supabase/migrations/20261222014000_phase7_knowledge_workspace.sql` (created, **not applied**): `notes` (title, content, `resource_id`, `collection_id`, `is_pinned`, search vector), `highlights` (text, annotation, colour check, resource), `highlight_tags`, `resource_reminders` (scheduled UTC time, IANA timezone, status check, `completed_at`) and `resource_views` (one row per user and resource).
- [x] RLS enabled on every new table; owner-only select/insert/update/delete policies compare `user_id` with `(select auth.uid())`; `anon` gets no grant; `resource_views` is read-only to clients.
- [x] `notes.resource_id` and `notes.collection_id` use `on delete set null` plus a `private.notes_validate_links` trigger that rejects another user's resource or collection, so notes survive resource deletion without cross-user links. `highlights.resource_id` and `resource_reminders.resource_id` cascade with the resource.
- [x] Indexes: owner + `updated_at`, pinned-first list order, resource lookups, reminder time buckets, GIN search vectors and `resource_views (user_id, last_viewed_at desc)`.
- [x] Helpers with `security definer`, `set search_path = ''` and explicit `auth.uid()` ownership checks: `mark_resource_viewed(uuid)` (throttled to one write per 30 minutes), `rediscover_resources(integer)` (archived and 14-day exclusions, date-seeded deterministic order, limit 1–24) and `recommend_related_resources(uuid, text, text, smallint, integer)` (active-space vector when ready, tags ×2 / collections ×3 / type ×1 fallback, `v_seen` prevents duplicates). Execute is granted to `authenticated` only.

### Notes

- [x] `src/features/notes/`: Zod schemas (100,000-character content cap, UUID ids, bounded paging and sort enum), RLS-backed queries with `notes` full-text search plus title `ilike`, server actions for create/update/delete/pin/load/list.
- [x] Optimistic concurrency: `updateNoteAction` compares the client's `baseUpdatedAt` and returns `code: "conflict"` when the row moved, without overwriting newer text.
- [x] `note-editor.tsx`: debounced autosave (1.2 s), single in-flight save with a pending flag, visible saved/dirty/saving/error/conflict states, reload on conflict, `beforeunload` warning while unsaved, explicit Save, preview mode, formatting toolbar (heading, bold, italic, bullet, numbered, quote, link), delete confirmation.
- [x] `src/lib/markdown.ts`: dependency-free renderer that escapes HTML first, then formats; links are limited to `http(s)` with `target="_blank" rel="noreferrer noopener"`. Rendered through `dangerouslySetInnerHTML` only for this escaped output.
- [x] `/notes` two-pane view: server-side debounced search, sort (last edited, newest, title), pin toggle, load-more paging, empty and error states; search never loads the whole library into the browser.

### Highlights

- [x] `src/features/highlights/`: schemas (5,000-character text and annotation caps, colour enum, max 12 tags), queries with full-text search over text and annotation, tag filter, resource filter and paging, actions for create/update/delete with tag sync by name.
- [x] `/highlights` view and `GET /api/highlights` (RLS client, bounded q/offset/limit): search, tag filter, colour marker, annotation, tags, resource link, copy to clipboard, edit dialog, delete confirmation, load more.
- [x] `highlight-dialog.tsx` is reused on the resource detail page, where the resource is fixed.

### Reminders

- [x] `src/features/reminders/`: schemas (ISO timestamp, 1–64 character timezone), queries with upcoming/overdue/completed buckets and counts for all three, actions for create/update/delete/complete/reopen.
- [x] `src/lib/reminder-time.ts`: `zonedLocalToIso` (two-pass DST correction), `isoToZonedLocalInput`, `classifyReminder`, `formatReminderTime`, `isValidTimeZone`, `detectTimeZone`.
- [x] `/reminders` view and `GET /api/reminders`: bucket tabs with counts, overdue styling, complete/reopen, edit and delete, and an explicit statement that only in-app reminders exist.

### Rediscovery, recommendations and connections

- [x] `/rediscover` lists up to 12 older resources with a reason badge, excludes archived rows, is stable per UTC day and rotates daily. Actions: open, favourite, mark learning, mark complete.
- [x] `markResourceViewed` runs through `after()` on the resource detail page only, so list renders and background queries never touch view history.
- [x] `getRelatedResources` and `getRecommendationsFromFavourite` call `recommend_related_resources` with the active provider/model/version from the embedding summary; no provider call happens per request and no cross-provider fallback exists.
- [x] Resource detail page adds notes, highlights, reminders and related-resource cards, each linking back; `/notes` and `/highlights` link to their resource.

### Export

- [x] `GET /api/export?format=json|csv` (`src/app/api/export/route.ts`): session identity from `getClaims()`, no user id from the request, `Cache-Control: no-store`, attachment filenames, safe JSON errors.
- [x] `src/lib/export/personal-export.ts` reads nine owner-scoped tables in 500-row pages with a 50,000-row cap and a `truncated` flag; no credential, token or key table is read.
- [x] JSON export: resources, collections, tags, resource-collection and resource-tag links, notes, highlights, highlight tags and reminders, with original UUIDs preserved.
- [x] `src/lib/export/csv.ts` + `csv-rows.ts`: documented columns, quoting and an apostrophe guard for cells starting with `= + - @`, tab or carriage return.
- [x] Settings → Privacy shows working JSON and CSV export buttons.

### UI and navigation

- [x] Sidebar gains a **Knowledge** section (Notes, Highlights, Reminders, Rediscover) with Lucide icons; `siteConfig` is 0.7.0 / Phase 7; the existing mobile bottom bar is unchanged.
- [x] All new pages reuse existing primitives (Card, Button, Badge, Input, Textarea, Select, Tabs, Dialog, ConfirmDialog, EmptyState, PageHeader), support dark and light themes, use responsive single-column layouts on mobile, and show loading, empty and error states.

### Checks

- [x] `npm run format:check` — exit 0.
- [x] `npm run lint` — exit 0.
- [x] `npm run typecheck` — exit 0.
- [x] `npm run build` — exit 0; `/notes`, `/highlights`, `/reminders`, `/rediscover`, `/api/export`, `/api/highlights` and `/api/reminders` build as dynamic routes.
- [x] `npm test` — **155 tests: 134 pass, 0 fail, 21 skipped**. New: `tests/phase7-unit.test.mjs` (27 tests). `tests/phase5-unit.test.mjs` now expects the Phase 7 migration as the newest file. Skipped: 7 auth, 7 library, 2 Phase 4, 3 Phase 5 search and 2 Phase 6 Ask integration tests because `TEST_SUPABASE_*` is not set.

### Written but NOT executed

- [ ] Live notes, highlights, reminders, rediscovery, recommendation and export behaviour — not run: the Phase 7 migration is not applied and no local Postgres/Docker is available. The SQL is statically reviewed and covered by text invariants only (no pgTAP run).
- [ ] Visual check of the new pages — the build passed, but the signed-in UI was not opened in a browser in this workspace.

### Remaining setup (manual)

1. Apply `supabase/migrations/20261222014000_phase7_knowledge_workspace.sql` in the Supabase SQL Editor (or `npm run db:push`). It is safe to re-run and does not touch Phase 4–6 data.
2. Open `/notes`, `/highlights`, `/reminders` and `/rediscover`; create a note, highlight and reminder, then open a resource and confirm the knowledge cards.
3. Export JSON and CSV from Settings → Privacy and check the row counts.

### Known limitations

- Phase 7 SQL, RPCs and export have not run against a live database.
- Notes use a small Markdown subset; there is no rich-text editor, import, sharing or collaboration.
- Reminders are in-app only; there is no email or browser push delivery.
- Recommendations inherit embedding freshness: without a ready active-space vector they fall back to tags, collections and type.

## Phase 8 — PWA, controlled resource sharing and security/performance hardening ✅ (complete in code, 2026-12-22)

### PWA and offline

- `src/app/manifest.ts` serves `/manifest.webmanifest` (name, short name, description, `start_url: "/"`, `scope: "/"`, `display: "standalone"`, theme/background colors, 192/512/maskable PNG icons in `public/icons/`); root metadata adds manifest link, icons, Apple touch icon and `appleWebApp`.
- `src/components/pwa/pwa-manager.tsx` registers `public/sw.js` only when `NODE_ENV === "production"` and shows a **Reload to update** banner for a waiting worker (`SKIP_WAITING` + `controllerchange`). `next.config.ts` serves `/sw.js` with `Cache-Control: no-cache, no-store, must-revalidate`, `Content-Type: application/javascript` and `Service-Worker-Allowed: /`.
- `public/sw.js` caches only allowlisted same-origin static GET responses (`/_next/static/`, `/icons/`, `/thumbnails/`) plus `/offline` and the `_next/static` assets referenced by it; old `mindvault-static-*` caches are removed on activation. Navigations are network-only with `/offline` fallback; `/api/`, `/auth/` and `/share/` are never intercepted. No auth tokens, credentials, private API responses, resources, notes, highlights, collections, conversations or settings are cached.
- `src/components/pwa/install-prompt.tsx` listens for `beforeinstallprompt`, renders a dismissible prompt only when installation is available, stays hidden in standalone/iOS standalone mode, remembers dismissal in `localStorage` and never reports fake success. `ios` Add to Home Screen relies on manifest/Apple metadata because Safari has no install prompt API.
- `/offline` (`src/app/offline/page.tsx`) is a minimal public page stating that library, search, Ask, sharing and settings are online-only. `src/lib/supabase/public-routes.ts` marks `/offline`, `/manifest.webmanifest`, `/sw.js` and `/share/*` session-free in the proxy.
- Limitations: no offline data store, mutation queue, background sync or cached private routes; a first visit/install and service-worker updates need network.

### Controlled resource sharing

- Private by default. Owners explicitly create a per-resource read-only link in `src/features/sharing/resource-share-panel.tsx` (on the resource detail page) with expiry Never/1/7/30 days, or manage/revoke links on `/shares` (`src/app/(app)/shares/page.tsx`). Revocation disables the link immediately and **never deletes the resource**; deleting the resource (or account cascade) removes share rows via composite cascade FK.
- Tokens: 32 random bytes from `node:crypto.randomBytes`, base64url (43 chars), generated server-side (`src/features/sharing/token.ts`). Only the SHA-256 lowercase hex digest is stored (`resource_shares.token_hash`, unique). The raw token appears once in the created link URL and is never persisted, logged or listed; the UI tracks the created share id and clears the one-time box on revoke.
- `/share/[token]` (`src/app/share/[token]/page.tsx`) is a dynamic, session-free public page using `createPublicSupabaseClient()` (public URL + publishable key only; no cookies, session, admin or secret key). It validates token format, hashes it, and calls `public.get_shared_resource(p_token_hash)`; output is limited to title, original URL, description (if present), resource type and platform. Invalid, expired, revoked and lookup-error cases all show the same generic unavailable state.
- URL safety/headers: public rows accept only `http:`/`https:` URLs with a hostname, no embedded credentials and bounded length; external links use `target="_blank" rel="noopener noreferrer nofollow"`. `next.config.ts` sets `Cache-Control: private, no-store, max-age=0`, `Referrer-Policy: no-referrer` and `X-Robots-Tag: noindex, nofollow, noarchive` on `/share/*`; page metadata is `noindex`.
- Public endpoint rate limit: built-in in-memory bounded limiter (60 requests / 60 s per client key derived from first `X-Forwarded-For` hop or `X-Real-IP`, never stored/logged). Per-process only; multi-instance deployments need shared storage.
- Migration `supabase/migrations/20261222015000_phase8_sharing_hardening.sql` (created, **not applied remotely**): only `public.resource_shares` + `public.get_shared_resource(text)`. Composite FK `(resource_id, user_id) -> resources(id, user_id) ON DELETE CASCADE`; RLS owner-only select/insert/update policies; no delete policy/grant; grants exclude `token_hash` from SELECT and restrict UPDATE to `revoked_at`; no anonymous table access. The `SECURITY DEFINER` RPC uses `SET search_path = ''`, requires a 64-char lowercase hex hash, active/unrevoked/unexpired row, returns only the five whitelisted columns and is executable by `anon, authenticated`. Without the migration, share actions show a clear setup notice and panels show empty states.
- Not supported: collection/library/AI-conversation sharing, share passwords, email notifications, analytics, comments, import, or anonymous listing. Anyone with an active link can view the shared resource until expiry/revocation.

### Security, accessibility and performance hardening

- `next.config.ts` adds `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin` (overridden to `no-referrer` on `/share/*`), restrictive `Permissions-Policy`, and a CSP baseline (`frame-ancestors 'none'; base-uri 'self'; form-action 'self'`). Existing Supabase/AI architecture, encryption, normalized errors, provider isolation and keyword fallback are unchanged.
- Accessibility: semantic headings/landmarks, labels, `aria-label`s on icon-only controls, `role="alert"` errors, polite status regions, keyboard-operable Radix dialog for revoke confirmation, visible focus rings and status badges not relying on color alone.
- Performance: `getOverviewData()` (`src/features/library/queries.ts`) uses head-only exact-count queries for the five preset stats instead of five full `listResources` calls, preserving user scoping and preset semantics; `src/lib/ai/rate-limit.ts` bounds its bucket map to 5,000 entries (evicting expired then oldest) to prevent spoofed client keys from growing memory.
- Overview head-count fix: verified preset semantics unchanged (all/recent = `status != archived`, archive = `status = archived`, favorites = `is_favorite AND status != archived`, learning = `status = learning`, unread = `status = unread`).

### Checks

- `npm run format:check`, `npm run lint`, `npm run typecheck`, `npm test` and `npm run build` pass locally after Phase 8 (see README for exact numbers). A local production `next start` check confirmed `/offline`, `/manifest.webmanifest`, `/sw.js`, invalid `/share/*` (generic unavailable + no-store/no-referrer/noindex headers), signed-out `/shares` redirect and `/login`; no authenticated/private data was requested.
- `npm test`: 187 tests, 164 pass, 0 fail, 23 skipped. New Phase 8: `tests/phase8-unit.test.mjs` (25 pass) + `tests/phase8-flows.test.mjs` (2 skipped live sharing/RLS/RPC tests). `tests/phase5-unit.test.mjs` migration-order expectation updated to Phase 8; no existing test was weakened or removed.
- No live database calls, no provider calls, no remote migrations and no deployment were performed.

### Written but NOT executed

- `tests/phase8-flows.test.mjs` (2 tests) requires dedicated `TEST_SUPABASE_URL`, `TEST_SUPABASE_PUBLISHABLE_KEY`, `TEST_SUPABASE_SECRET_KEY` with **all migrations through Phase 8** applied to a test project; never point these at production.
- Browser-level checks of install prompt, service-worker update, offline fallback and live share creation need a production build served over HTTPS/localhost plus the applied Phase 8 migration.

### Remaining setup (manual)

1. Review and apply `supabase/migrations/20261222015000_phase8_sharing_hardening.sql` in a test project first (Phase 6 and Phase 7 must already be applied in order).
2. Optionally run `tests/phase8-flows.test.mjs` with dedicated test `TEST_SUPABASE_*` variables.
3. Run a production build (`npm run build && npm start`) over HTTPS/localhost to verify installability, update banner, `/offline` and `/share/[token]`.
4. Use a shared/distributed rate limiter if deploying multiple instances.
5. Ensure the reverse proxy overwrites `X-Forwarded-For`.

### Known limitations

- Phase 8 SQL, live share creation/revocation and the public RPC have not run against a real database.
- Offline support is a static shell/offline fallback only; the app is online-only for library, search, Ask, sharing and settings.
- Sharing is per-resource bearer links only; no collection sharing, passwords, notifications or collaboration.
- PWA install/update/offline behavior has been unit/static tested only, not browser-tested in this workspace.

## Phase 9 — Intelligent capture and autonomous AI organization ✅ (complete in code, 2026-12-23)

### Capture entry points

- [x] PWA share target: `src/app/manifest.ts` adds `share_target` (`method: "GET"`, `action: "/share-target"`, params `title`/`text`/`url`). Protected page `src/app/(app)/share-target/page.tsx` bounds query params (`title` 500, `text` 5000, `url` 2048), marks the page `noindex`, and renders `ShareTargetCapture`.
- [x] `src/features/library/share-target-capture.tsx` extracts the first link from `url`/`text`/`title`, uses leftover shared text as the description, auto-saves once via `saveResourceAction` with `captureSource: "share_target"`, and shows saving, saved (view/library links), duplicate (view existing/open original), missing-link (open quick save/library) and error-with-retry states. Auto-save timer scheduling lives in `src/features/library/share-target-auto-save.ts` (`scheduleShareTargetAutoSave`), which marks the save as started only when the timer fires, so React StrictMode's development setup → cleanup → setup lifecycle reschedules instead of cancelling the only attempt, callback identity changes cannot cancel it, cleanup always clears pending timers, and a started attempt cannot submit twice. `/share-target` stays protected; `/share/*` remains public and session-free.
- [x] Quick save dialog (`src/features/library/save-resource-dialog.tsx`): title **Quick save**, type option `auto`, **Paste link** button using `navigator.clipboard.readText()`, `onPaste` URL extraction with `extractFirstUrl`, capture source `paste` or `quick_save`, safe clipboard errors, and copy explaining immediate save plus background extraction/AI organization. Top bar action is labelled **Quick save**.
- [x] `extractFirstUrl` / `sharedTextWithoutUrl` trim surrounding text/trailing punctuation, preserve balanced parentheses and reject non-http(s) links. `captureSourceSchema` (`manual | quick_save | share_target | paste`) validates input; `parseResourceUrl` now accepts bracketed IPv6 literal hosts for public IPv6 URLs.

### Safe page extraction

- [x] `src/lib/capture/extract-core.ts` (pure, dependency-free): URL validation blocks non-http(s), embedded credentials, non-80/443 ports, blocked internal/metadata hostnames and private/loopback/link-local/CGNAT/documentation/benchmarking/multicast/reserved IPv4 and IPv6 (including IPv4-mapped/compatible and NAT64); requires every DNS result to be public (`validateResolvedTarget`); platform policy skips YouTube/Instagram/WhatsApp (`platform_limited`) and PDF/video/archive/office/binary URLs (`unsupported_content_type`).
- [x] `extractUrlContent` revalidates every redirect (max 4), enforces 8 s timeout and 1.5 MB cap, accepts only HTML/XHTML/plain text (conservative sniff when content type missing), rejects non-2xx, and maps failures to safe codes (`invalid_url`, `blocked_url`, `dns_error`, `too_many_redirects`, `http_error`, `timeout`, `too_large`, `network_error`, `unsupported_content_type`, `platform_limited`, `extraction_failed`).
- [x] `extractReadableContent` parses Open Graph/Twitter/title/description/site name and readable body text without dependencies; strips scripts/styles/nav/footer/iframe, decodes entities, clamps title (500), description (5000), site name (200), text (12000) characters. Page scripts are never executed.
- [x] `src/lib/capture/extractor.ts` (`server-only`): `node:dns/promises` all-address lookup, custom pinned `safeLookup` at connection time to prevent DNS rebinding, `node:http`/`node:https` request with timeout/byte cap, `Accept-Encoding: identity`, no cookies/Authorization/app credentials, no child processes or browser automation.

### Autonomous AI organization

- [x] `src/lib/enrichment/registry.ts`: answer models `gemini-3.5-flash-lite` (Google Gemini) and `nvidia/nemotron-3.5-lightning-30b-a3b` (NVIDIA Nemotron), batch limit 3, max output tokens 1200. Organization follows the active provider only; no separate selector and no cross-provider fallback.
- [x] `src/lib/enrichment/schema.ts`: strict Zod object (`summary` required; optional/nullable `title`, `description`, `type`, `tags`, `collection_id`, `new_collection_name`; unknown keys rejected), bounded lengths, UUID check, max 24 raw tags sanitized to max 8 normalized tags. `parseEnrichmentOutput` accepts raw JSON, fenced JSON or one JSON object in prose and rejects malformed/overlong/unknown-field output.
- [x] `src/lib/enrichment/prompt.ts`: system instruction treats retrieved content as untrusted data; user prompt fences URL/stored/extracted data inside `<untrusted_content>`, neutralizes embedded delimiters, lists locked fields, existing collections (bounded 50) and existing tags (bounded 100), and caps total prompt length at 19,500 characters. `extractionForPrompt` reports ready, failed or skipped extraction status accurately.
- [x] `src/lib/enrichment/enrichment-worker-core.ts` (pure/testable): bounded batch claim, provider scoping, verified model check (`unsupported_model` for mismatches), extraction reuse for stored ready/skipped results, safe extraction failure fallback to stored metadata, manual lock enforcement, unknown collection dropping, single collection/new-collection rule, strict output parsing and failure mapping (no raw provider errors).
- [x] `src/lib/enrichment/enrichment-worker.ts` (`server-only`): checks encryption key, active provider and saved provider credential before claiming; runs bounded batch via `generateTextForUser` with the job's own provider/model.
- [x] `src/lib/enrichment/enrichment-job-client.ts` (`server-only`): narrow admin-client wrapper for `claim_enrichment_jobs`, `record_enrichment_extraction`, `complete_enrichment_job`, `fail_enrichment_job`.

### Capture, locking and background integration

- [x] `src/features/library/actions.ts`: `saveResourceAction` records `capture_source`, lock flags for user-supplied fields and manual link sources; schedules embedding and enrichment processing with `after()` (best effort). On insert error `23505` it re-reads the authenticated user's existing row through the user-scoped query and returns the `duplicate` response. `updateResourceAction` sets all five lock flags (`title_locked`, `description_locked`, `type_locked`, `tags_locked`, `collections_locked`), reconciles links incrementally through `syncResourceLinks` (deletes only links removed from the submitted set; inserts new links with `source: "manual"`), and schedules both embedding and enrichment processing with `after()` so a job requeued after an in-flight content change can be picked up. `retryResourceEnrichmentAction` validates ownership server-side via `enqueue_my_resource_enrichment` and returns queued/waiting/not-found outcomes.
- [x] `src/features/settings/ai-actions.ts`: saving/removing a provider key or switching the active provider calls `enqueue_my_enrichment_jobs` best-effort and schedules a worker batch. That RPC requeues unfinished resources, resources not successfully organized with the active provider, and resources completed under another provider; when the active provider lacks a credential it marks them `waiting_for_ai` (`credential_missing`) without a provider call. No page independently triggers enrichment processing.
- [x] `src/features/library/queries.ts` + `src/types/index.ts`: map `ai_summary`, `capture_source`, extraction/enrichment statuses and error codes (validated safe token format), extracted fields and lock booleans. Added `CaptureSource`, `ExtractionStatus`, `EnrichmentStatus` types.
- [x] `src/features/library/resource-detail.tsx`: **AI organization** card with AI summary, status labels, safe error messages, **Retry AI organization**, **Open AI settings**, and bounded polling (4 s interval, 60 s deadline) while queued/running/pending. Information card shows capture/extraction/enrichment status rows.
- [x] `src/lib/site.ts` and `package.json`: version `0.9.0`, Phase 9 wording.

### Database

- [x] `supabase/migrations/20261222017000_phase9_intelligent_capture.sql` (created, **not applied**): resource columns `capture_source`, five lock flags, `extraction_status`/`extraction_error_code`, extracted title/description/site name/text/timestamp, `enrichment_status`/`enrichment_error_code`/timestamp, check constraints and index; `source` (`manual`/`ai`) on `resource_tags` and `resource_collections`; `embedding_jobs.job_type` (`embedding`/`enrichment`) and claim index; provider/model helpers; insert trigger that queues enrichment or marks `waiting_for_ai`; idempotent backfill.
- [x] Worker RPCs (service-role only): `claim_enrichment_jobs` (stale-lock recovery, provider/model active check, `FOR UPDATE SKIP LOCKED`, 5-minute lock), `record_enrichment_extraction`, `complete_enrichment_job` (lock token, ownership, provider check, content-hash requeue, lock flags, AI-only link refresh, case-insensitive tag reuse with max 2 new/8 total, existing collection preference, max 1 new/50 collections, no resource deletion), `fail_enrichment_job` (bounded backoff 30 s × attempt capped at 300 s, waiting-for-AI non-retryable codes), `mark_enrichment_waiting_for_user`.
- [x] Authenticated RPCs: `enqueue_my_resource_enrichment(uuid)` and `enqueue_my_enrichment_jobs()` derive identity from `auth.uid()`, scope to owned resources and return `queued | waiting_for_ai | not_found` / count.
- [x] All new functions are `SECURITY DEFINER` with `set search_path = ''`; worker RPCs revoked from browser roles and granted only to `service_role`; user RPCs granted only to `authenticated`; earlier migrations untouched and no resource/link deletion introduced.
- [x] `supabase/migrations/20261222018000_phase9_duplicate_resource_hardening.sql` (created, **not applied**): fails closed before index creation if duplicate `(user_id, normalized_url)` groups exist, raising a clear exception with in-file read-only diagnostic query and manual reconciliation guidance; never deletes or merges rows. Otherwise adds unique partial index `resources_user_normalized_url_uidx` on `resources (user_id, normalized_url) where normalized_url is not null`. Existing `20261222016000_corrective_hardening.sql` and `20261222017000_phase9_intelligent_capture.sql` were not modified.

### Tests executed in this phase

- [x] `npm run format:check` — exit 0.
- [x] `npm run lint` — exit 0, no warnings/errors.
- [x] `npm run typecheck` — exit 0.
- [x] `npm run build` — exit 0; compiled successfully, 31 static pages generated, route table includes dynamic `/share-target`.
- [x] `npm test` — **238 tests: 215 pass, 0 fail, 23 skipped** (script now uses `node --experimental-test-module-mocks --import tsx --test tests/` for behavior tests). `tests/phase9-unit.test.mjs`: 31 passing tests covering extraction URL/SSRF/IP/DNS/redirect/limits/content-type/platform policy, readable extraction/entities, pasted/shared URL extraction, extractor static security, strict enrichment parsing (accept/reject), prompt fencing/caps, worker core (provider scoping, batch clamp, extraction reuse/failure, locks, collections, malformed/provider errors, unsupported model, ignored locks, batch resilience), capture schemas/actions/settings/query/detail wiring, update scheduling both workers, PWA share target and quick-save paste flow, migration invariants and duplicate-resource hardening migration invariants. New `tests/phase9-behavior.test.mjs`: 5 passing tests covering share-target auto-save under StrictMode setup → cleanup → setup, timer replacement on callback identity changes, cleanup and duplicate-submission protection, missing-URL no-op, `updateResourceAction` scheduling one embedding and one enrichment `after()` batch with lock flags preserved, and two mocked concurrent `saveResourceAction` calls racing past the pre-check where one inserts and the loser receives `23505`, re-reads its own user-scoped existing row and returns the duplicate response. The fake database enforces the unique partial index for that test; this is not live PostgreSQL concurrency verification. Skipped tests remain the 23 live integration tests that need `TEST_SUPABASE_*`; they were not run here and are not claimed as passed.
- [x] Existing test expectations updated legitimately: Phase 5/Phase 9 newest-migration assertions now expect `20261222018000_phase9_duplicate_resource_hardening.sql` newest, and Phase 9 update-action source assertion covers both scheduled workers. No test was weakened or removed.

### Written but NOT executed

- [ ] Live database behaviour for Phase 9 (share-target auto-save, extraction persistence, enrichment worker RPCs, lock/source/collection/tag constraints, retry/stale-lock/provider-switch recovery, duplicate-resource migration preflight/unique index and live concurrent duplicate saves) — not run: the Phase 9 and duplicate-resource hardening migrations are not applied and no local Postgres/Docker is available. SQL is statically reviewed and covered by text invariants; duplicate concurrency behavior is covered only against a mocked Supabase boundary.
- [ ] Live external page extraction and real AI organization calls — not run: no network fetches or provider calls were made in tests; unit tests use injected fetchers/generators and fake job clients.
- [ ] Browser-level PWA share-target test on a production HTTPS/localhost build — not run in this workspace.

### Remaining setup (manual)

1. Apply `supabase/migrations/20261222016000_corrective_hardening.sql` (after Phase 8), then `supabase/migrations/20261222017000_phase9_intelligent_capture.sql`, then `supabase/migrations/20261222018000_phase9_duplicate_resource_hardening.sql` in the Supabase SQL Editor (or `npm run db:push`). **Not applied automatically.** Phase 9 is safe to re-run and does not delete existing data. If the duplicate-resource migration reports existing duplicate groups, use the diagnostic query and manual reconciliation guidance in that file and rerun; it never deletes or merges data automatically.
2. Ensure `AI_CREDENTIALS_ENCRYPTION_KEY` is set and the active provider has a saved/tested key; otherwise resources save normally and remain `waiting_for_ai` until a key is added or the provider is switched.
3. Save resources from Quick save, paste and the installed PWA share target; confirm the resource detail AI card shows extraction/enrichment progress, AI summary, status and retry after failures. Background enrichment is best-effort and triggered by actions/settings/retry only; no page independently runs the enrichment worker, so unattended queues need a future scheduled worker.
4. Optionally run integration tests against a separate dedicated test project with all migrations through Phase 9 plus the duplicate-resource hardening migration applied and `TEST_SUPABASE_*` set.

### Known limitations

- Phase 9 SQL, live extraction, AI organization, share-target auto-save and live PostgreSQL duplicate-race/unique-index behavior have not run against a live database.
- Restricted platforms (YouTube, Instagram, WhatsApp) and PDF/video/archive/office/binary URLs are intentionally skipped by policy rather than scraped or downloaded; no transcript or private-content access is claimed. Paywalled, script-rendered or authenticated pages may yield little or no extracted text.
- Background enrichment is best-effort per request from save/update/retry/settings actions with bounded batches; no page independently triggers processing, and without a scheduled/external worker pending jobs wait. Retries are durable in Postgres but no always-on queue worker exists yet.
- AI output is schema-validated and bounded but can still be imperfect; manual edits are locked and AI never deletes resources or manual links. AI may create at most 2 new tags and one new collection per run within existing caps.
- PWA share-target installation and share-sheet behaviour needs browser-level verification on a production HTTPS/localhost build; the StrictMode timer lifecycle is covered by helper behavior tests.

## Phase 10 — Mobile experience, usability and performance ✅ (complete in code, 2026-12-23)

### Scope

- Mobile-first polish of the existing application only. No new features, no migration, no environment variable, no dependency and no change to Supabase RLS, AI providers, encrypted credentials, search, capture, enrichment, PWA or sharing logic.

### Mobile shell and navigation

- [x] Mobile bottom bar keeps 4 primary destinations plus **More**: Overview (shown as Home), All Resources (shown as Library), Search, Ask MindVault (shown as Ask). Collections moved into the More drawer with the other destinations.
- [x] Active state is shown for the current route; **More** is highlighted on every secondary page. Touch targets are at least 44 px tall (`h-16 min-h-11`), labels truncate, safe-area padding is kept and the More drawer header leaves room for the close button.
- [x] `Search` is now a first-class sidebar item in the Library section (`src/lib/site.ts`, `src/components/layout/nav-icons.ts`, `sidebar.tsx`).
- [x] Top bar: the duplicate mobile search icon was replaced by a compact 40 px **Quick save** button that is always visible (icon on phones, text on larger screens), so capture is reachable from every screen.
- [x] `viewport` adds `viewportFit: "cover"` and `interactiveWidget: "resizes-content"` so safe areas and the on-screen keyboard work on phones.

### Responsive and usability polish

- [x] `globals.css`: body `overflow-x: clip`, `touch-action: manipulation` on interactive controls, 16 px `input`/`select`/`textarea` below 640 px (prevents iOS focus zoom), scrollbar gutter removed below 768 px, reduced-motion rules kept.
- [x] Resource detail: smaller phone padding and title, full-width primary actions on small screens, lazy/async thumbnail image.
- [x] Collection detail/card: smaller phone padding, wrapping title, two-line clamped name.
- [x] Settings: tab strip wraps on phones instead of scrolling sideways, larger tab touch height, version badge reads `v0.10.0` from `siteConfig` (no hard-coded Phase 5 text).
- [x] Notes: list height capped at 45dvh on phones, selecting a note scrolls the editor into view, larger editor toolbar/delete buttons on phones.
- [x] Search: filters collapse behind a **Filters (n)** button on phones (auto-opened when a filter is active), semantic mode description now names the active AI provider instead of only Gemini, results area exposes `aria-busy`.
- [x] Ask MindVault: card fills the visible phone height (`h-[calc(100dvh-12.5rem)]`, min 360 px), history list capped on phones, larger history/new buttons, auto-scroll respects reduced motion.
- [x] Search clear button and note toolbar controls use larger touch targets; reduced motion is respected globally and by Ask auto-scroll.

### Reliability and bounded requests

- [x] New `src/lib/client-request.ts`: `RequestTimeoutError`, `isAbortError`, `isTimeoutError`, `fetchWithTimeout` (hard timeout, external signal support, no request start when already aborted, injectable fetch for tests) and `withTimeout` (late rejections marked handled).
- [x] Ask uses a 60 s fetch timeout (server provider timeouts stay shorter); a timeout shows "The assistant took too long to answer" and keeps the question for **Retry**. Stop still reports "Generation stopped".
- [x] Highlights and Reminders API loads use 15 s timeouts with clear timeout messages; Search **Load more** uses 30 s and clears its loading state in every path.
- [x] ResourceBrowser, NotesView, HighlightsView and RemindersView ignore stale responses after a newer request or unmount and always clear loading in `finally`.
- [x] ResourceBrowser shows inline first-page and Load-more errors with **Try again** instead of toast-only failures, and remembers grid/list in `localStorage` (`mindvault.resource.view.v1`).
- [x] Notes and Highlights catch thrown load errors so the view never stays in loading.
- [x] Root `error.tsx` no longer mentions a demo library; new `src/app/(app)/error.tsx` keeps the shell usable with **Try again** and **Back to overview**; both use shared `src/components/shared/error-state.tsx`.

### Quality and architecture pass

- [x] Navigation metadata centralized in `src/lib/site.ts`: explicit `section` and `mobileLabel` fields, ordered `navSections`, `sidebarNavSections`, `mobilePrimaryNavItems`, `mobileSecondaryNavSections`, `settingsNavItem`, segment-aware `isActiveNavPath` and longest-prefix `getNavItemByPath`. Sidebar, mobile bottom bar, More drawer, hamburger drawer and top bar consume the same config; shared `NavIcon` avoids components created during render.
- [x] Note editor autosave hardened: stable save function via refs, timer cleanup, conflict detection, follow-up save for edits made while a save is in flight, `epoch` invalidation on reload/delete/unmount, and `beforeunload` coverage for error state.
- [x] Ask hardened: shared abort classifier, request and conversation sequence guards, optimistic-message cleanup, Stop/reset invalidation, stale conversation-load protection, disabled suggestion/retry controls while loading, and explicit loading copy.
- [x] ResourceBrowser first-page and Load-more requests are sequenced and timed out (30 s), with stale-response guards and `useId`-scoped field IDs; Search load-more is invalidated on URL/apply resets and guards duplicate requests; Reminders tracks which bucket loaded data belongs to so stale lists/empty states cannot flash.
- [x] Notes, Highlights and Reminders use criteria refs to avoid initial/StrictMode duplicate loads, show inline errors with retry, hide empty states while errored, and catch thrown action failures.
- [x] Action handlers across notes, highlights, reminders, collections, sharing, capture, settings, resource cards, resource detail and auth forms catch thrown network failures and show clear inline/toast errors while always clearing pending state.
- [x] Added behavior tests for navigation section config, active-path segment boundaries and path lookup; `tests/phase10-unit.test.mjs` now has 22 tests.

### Tests executed in this phase

- [x] `npm run format:check` — exit 0.
- [x] `npm run lint` — exit 0, no warnings/errors.
- [x] `npm run typecheck` — exit 0.
- [x] `npm test` — **260 tests: 237 pass, 0 fail, 23 skipped**. `tests/phase10-unit.test.mjs` (22 tests): timeout/abort/pre-aborted-signal behaviour and fetch init pass-through with injected fake fetch functions, `withTimeout` value/timeout/late-rejection handling, abort/timeout classifiers, mobile primary navigation set and Search icon, short labels/More active state/safe area wiring, explicit navigation sections and active-path segment boundaries, top bar Quick save wiring, viewport/CSS invariants, stale-response and loading cleanup wiring, error boundaries, responsive polish, version and unchanged dependency set. Updated `tests/phase8-unit.test.mjs` version expectations to `0.10.0` and Phase 10. Skipped tests remain the 23 live integration tests that need `TEST_SUPABASE_*`; they were not run here.
- [x] `npm run build` — exit 0; production build succeeds, all routes present including `/search`, `/ask`, `/notes`, `/share-target`.

### Not verified

- [ ] Browser-based visual checks at 320/375/430/600/768/1024/1280/1440/1920 px — not run in this workspace. Responsive behaviour was reviewed in source and covered by static/unit tests only.
- [ ] Real-device checks (safe areas, on-screen keyboard, touch targets) — not run.
- [ ] Core Web Vitals (LCP/INP/CLS) and bundle measurements — not measured. No performance claims are made.
- [ ] Live database/provider behaviour — unchanged by this phase.

### Known limitations

- `withTimeout` only stops waiting for a server action; it cannot cancel the work on the server.
- Long resource lists still use Load more pagination; no virtualization was added.
- No new caching layer or database indexes were added; server queries and RLS boundaries are unchanged.
- In-memory rate limiters and the existing best-effort background worker behaviour are unchanged.

## Phase 11 — Intelligent rediscovery and personalized recommendations ✅ (complete in code, 2026-12-23)

### Scope

- Final planned feature phase: genuinely useful sectioned rediscovery, explainable personalized recommendations from real signals, persistent dismiss/revisit feedback and on-demand related resources, integrated into `/rediscover` and the Overview dashboard while preserving Phase 7–10 behavior and all existing security boundaries.

### Rediscovery feed and ranking

- [x] Migration `supabase/migrations/20261223000000_phase11_intelligent_rediscovery.sql` adds `public.resource_feedback`, `get_rediscovery_feed(p_section, p_limit, p_offset)` and replaces `recommend_related_resources` with feedback filtering; old migrations untouched.
- [x] Sections: `forgotten` (not opened in 14 days; never-opened first, date-seeded md5 rotation), `recent_unexplored` (saved in 14 days and not opened), `continue_learning`, `important` (favourite/important) and `random` (date-seeded). Archived, dismissed and recently revisited (14 days) rows are excluded in SQL.
- [x] Pure client-safe logic in `src/features/rediscover/ranking.ts`: `rankRecommendations`, `scoreRecommendation`, `buildRecommendationExplanation`, `buildRediscoveryFeed`, `appendUniqueRediscoveryItems` and type guards. Labels/section metadata/explanation sentences in `labels.ts`.
- [x] Cross-section duplicate priority `continue_learning` → `recent_unexplored` → `forgotten` → `important` → `random`; archived/excluded/dismissed rows dropped in memory as well.
- [x] Server orchestration in `src/features/rediscover/rediscovery-core.ts` + `queries.ts`: parallel bounded section RPCs, one bounded hydration query (up to 48 ids), Phase 7 `rediscover_resources` fallback when `get_rediscovery_feed` is missing with honest `storageReady: false`, and failure-tolerant `getRediscoveryPreview`.
- [x] Load-more: `buildMoreRediscoveryFromDeps`, `loadMoreRediscoveryAction`, schemas bound section enum, offset 0–200, limit 1–12 and exclude ids ≤ 48; raw offset advances by rows returned while shown ids are filtered in memory.

### Recommendations

- [x] `src/features/recommendations/recommendation-core.ts` (dependency-injected, no server-only imports) + `queries.ts`: `buildRelatedRecommendations`, `buildPersonalizedRecommendations`, `loadEmbeddingContextSafely`. Seeds are up to two real signals (latest non-archived favourite, latest learning resource, latest active save).
- [x] Scoring order embeddings (`similar_content`) → shared collections (×3) → shared tags (×2 each) → same type (×1) → earlier SQL order; self, archived, excluded, unrelated and duplicate candidates removed; limit clamped to 1–12.
- [x] Explanations name only real shared signals (tags, collection count, type, active-space similarity) and the real seed title. No invented views/activity and no AI-generated reasons.
- [x] No provider calls or credentials: only active embedding context metadata is read; missing provider/key/settings failure falls back to metadata recommendations. No full-library AI upload; existing vectors are compared in SQL only when ready.
- [x] Missing recommendation RPC returns `storageReady: false`; generic errors throw and are caught by page/preview boundaries. No cross-provider vector comparison; the verified provider-space contract is preserved.
- [x] Related resources disclosure UI (`src/features/recommendations/related-resources-disclosure.tsx`) with on-demand loading, timeout, sequence/unmount guards, loading/empty/migration/error states and explanation sentences; resource knowledge area updated.

### Feedback, UI and integration

- [x] `resource_feedback` migration: composite cascade FK `(resource_id, user_id) → resources(id, user_id)`, check requiring `dismissed_at` or `revisited_at`, indexes, `updated_at` trigger, owner-only RLS select/insert/update/delete, revoke-all then authenticated-only table grants. RPCs are `SECURITY DEFINER` with `set search_path = ''`, `auth.uid()` ownership, bounded inputs, execute revoked from all roles and granted to `authenticated` only.
- [x] `src/features/rediscover/actions.ts`: `dismissRecommendationAction`, `markResourceRevisitedAction` (upsert only `resource_feedback`, never touch `resources` or `resource_views`), `loadMoreRediscoveryAction`; auth/UUID validation, safe error codes and layout revalidation.
- [x] `src/features/recommendations/actions.ts`: `loadRelatedResourcesAction` with session, UUID/limit validation and safe errors.
- [x] `/rediscover` view: sectioned feed with reason badges; actions open, favourite, remind (`ReminderDialog`), mark learning, mark completed, **Revisited**, **Dismiss**; recommendations with explanation sentences and dismiss; per-section load-more with timeout/sequence/stale-response guards, disabled loading and retry; migration/setup notice; empty/loading/error states.
- [x] `/rediscover/page.tsx` loads feed and recommendations in parallel with `Promise.allSettled` and independent error flags.
- [x] Overview (`src/app/(app)/page.tsx` + `overview-view.tsx`) shows a failure-tolerant rediscovery/recommendations preview with a link to `/rediscover`; preview failures hide the section instead of breaking the dashboard.
- [x] Preserved Phase 7–10 behavior: navigation config, `ErrorState`, request helpers, existing RPC signatures, search/Ask/capture/enrichment/sharing/PWA code untouched.
- [x] Version bumped to `0.11.0` / `Phase 11 - Intelligent rediscovery and personalized recommendations`; existing version and migration-order test expectations updated (`tests/phase5-unit.test.mjs`, `phase8-unit.test.mjs`, `phase9-unit.test.mjs`, `phase10-unit.test.mjs`).

### Tests executed in this phase

- [x] `npm run format:check` — exit 0.
- [x] `npm run lint` — exit 0, no warnings/errors.
- [x] `npm run typecheck` — exit 0.
- [x] `npm test` — **284 tests: 261 pass, 0 fail, 23 skipped**. New `tests/phase11-unit.test.mjs` (19 tests): vocabulary/labels, explanation content, ranking order and suppression, cross-section dedupe priority, dismissed/archived/excluded filtering, pagination append/bounds, empty library, Phase 7 fallback/missing storage, personalized seeds/no-credentials/embedding reuse/duplicate candidates, related filtering, Zod bounds, timeout/stale-response/loading wiring, Overview and `/rediscover` integration, server-boundary/provider-call/secret checks and migration invariants. New `tests/phase11-behavior.test.mjs` (5 tests, Node module mocks): dismiss/revisit upsert payloads on `resource_feedback` only, validation/session/error-code mapping without leaking raw database text, bounded load-more delegation/errors and related-resource action behavior. Skipped tests remain the 23 live integration tests needing `TEST_SUPABASE_*`; they were not run here.
- [x] `npm run build` — exit 0; production build succeeds, all routes present including `/rediscover`.

### Not verified

- [ ] Live database behavior for Phase 11 — migration not applied remotely; RLS, composite FK, feedback filtering, section queries, pagination and replacement recommendation RPC have not run against PostgreSQL.
- [ ] Live cross-user isolation for `resource_feedback` — enforced in SQL/RLS and covered by static invariants only, not by a live database test.
- [ ] Browser-level `/rediscover` and Overview interactions, loading/error states and responsive layout — not run in this workspace.
- [ ] Real AI provider/embedding calls — none made; recommendations reuse only already-stored embeddings or metadata.

### Known limitations

- Phase 11 requires its migration for persistent feedback and sectioned feeds; before it is applied, `/rediscover` falls back to the Phase 7 forgotten list without feedback filtering and shows a setup notice.
- Recommendations never generate embeddings or call an AI provider; libraries with no ready active-space embeddings and no shared metadata get no recommendations.
- Random rediscovery order is seeded per UTC day and only personalizes through feedback exclusion.
- `withTimeout` stops waiting for server actions but cannot cancel server-side work.

## Later phases — planned

- **Thumbnails (later):** image/favicon extraction and thumbnail storage (Phase 9 extracts text metadata only).
- **Organization (later):** nested collection UI enhancements, tag management/rename/merge, smart views, bulk actions, `user_settings.theme` sync.
- **Sharing and collaboration (later):** shared collections, share passwords, notifications, account deletion.
- **Background infrastructure and reliability:** scheduled/external workers, metadata refresh, link health checks, scheduled digest/reminders, error tracking/audit logs, distributed rate limiting, backup/recovery.
- **Polish and launch:** performance budgets, accessibility audit, end-to-end tests, monitoring, onboarding and launch checklist.
