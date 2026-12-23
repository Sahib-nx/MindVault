// MindVault Pass 1 — Navigation Responsiveness & Performance Regression Tests
// ---------------------------------------------------------------------------
// Runs with `npm test` without network, database or AI credentials.

import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const read = (...parts) => readFileSync(join(root, ...parts), "utf8");

test("authenticated app and heavy routes provide immediate loading boundaries with reduced-motion pulse", () => {
  const paths = [
    ["src", "app", "(app)", "loading.tsx"],
    ["src", "app", "(app)", "search", "loading.tsx"],
    ["src", "app", "(app)", "ask", "loading.tsx"],
    ["src", "app", "(app)", "resources", "[id]", "loading.tsx"],
  ];
  for (const parts of paths) {
    const file = join(root, ...parts);
    assert.equal(existsSync(file), true, `${parts.join("/")} exists`);
    const content = readFileSync(file, "utf8");
    assert.match(content, /aria-busy="true"/);
    assert.match(content, /motion-safe:animate-pulse/);
    assert.doesNotMatch(content, /^"use client"/m);
  }
});

test("Search page shell does not block on embedding status or empty-query search execution", () => {
  const page = read("src", "app", "(app)", "search", "page.tsx");
  assert.doesNotMatch(page, /loadEmbeddingSettingsSummary/);
  assert.match(page, /if \(!parsed\.query\)/);
  assert.match(page, /deferEmbeddingSummary/);
  assert.match(page, /<Suspense fallback=\{<SearchLoading \/>\}>\s*<InitialSearchResults/);

  const statusRoute = read("src", "app", "api", "search", "status", "route.ts");
  assert.match(statusRoute, /supabase\.auth\.getClaims\(\)/);
  assert.match(statusRoute, /"Cache-Control": "no-store"/);
});

test("SearchView uses non-blocking status fetch, direct interactive search and stale-request guards", () => {
  const view = read("src", "features", "search", "search-view.tsx");
  assert.match(view, /fetchWithTimeout\(\s*"\/api\/search\/status"/);
  assert.match(view, /controller\.abort\(\)/);
  assert.match(view, /const requestId = \+\+searchRequestRef\.current/);
  assert.match(view, /requestId !== searchRequestRef\.current\) return/);
  assert.match(view, /window\.history\.replaceState\(null, "", stateUrl\)/);
  assert.match(view, /window\.history\.pushState\(null, "", stateUrl\)/);
  assert.doesNotMatch(view, /router\.replace\(stateUrl/);
  assert.match(view, /onPopState/);
  assert.match(view, /mountedRef\.current = false/);
});

test("auth claims and user AI settings are deduplicated per request with React cache()", () => {
  const authServer = read("src", "lib", "auth", "server.ts");
  assert.match(authServer, /export const getVerifiedSessionClaims = cache\(/);
  assert.match(authServer, /getCurrentUser = cache\(/);

  const queries = read("src", "features", "library", "queries.ts");
  assert.match(queries, /getVerifiedSessionClaims/);

  const loader = read("src", "lib", "ai", "settings-loader.ts");
  assert.match(loader, /export const loadUserSettingsAndCredentials = cache\(/);
  assert.match(loader, /Promise\.all\(\[\s*loadCredentials\(\),\s*loadSettings\(\),\s*\]\)/);

  const aiSettings = read("src", "features", "settings", "ai-settings.ts");
  assert.match(aiSettings, /loadUserSettingsAndCredentials/);

  const embeddingService = read("src", "lib", "embeddings", "embedding-service.ts");
  assert.match(embeddingService, /loadUserSettingsAndCredentials/);
});

test("ResourceDetail polls only the lightweight authenticated status endpoint with backoff and abort cleanup", () => {
  const route = read("src", "app", "api", "resources", "[id]", "status", "route.ts");
  assert.match(route, /supabase\.auth\.getClaims\(\)/);
  assert.match(route, /\.eq\("id", resourceId\)\s*\.eq\("user_id", userId\)/);
  assert.match(route, /"Cache-Control": "no-store"/);
  assert.doesNotMatch(
    route,
    /getNotesForResource|getHighlightsForResource|getRemindersForResource|getResourceShares|getRelatedResources/,
  );

  const detail = read("src", "features", "library", "resource-detail.tsx");
  assert.doesNotMatch(detail, /window\.setInterval/);
  assert.match(detail, /BACKOFF_MS = \[4_000, 8_000, 15_000\]/);
  assert.match(detail, /Still processing in the background/);
  assert.match(detail, /Refresh status/);
  assert.match(detail, /inFlight\?\.abort\(\)/);
  assert.match(detail, /visibilitychange/);
});

test("mutations scope revalidatePath instead of forcing unnecessary global layout invalidations", () => {
  const libraryActions = read("src", "features", "library", "actions.ts");
  assert.match(libraryActions, /function refreshResourceState\(resourceId: string\)/);
  assert.match(libraryActions, /refreshResourceState\(parsed\.data\.id\)/);

  const notesActions = read("src", "features", "notes", "actions.ts");
  assert.doesNotMatch(notesActions, /revalidatePath\("\/", "layout"\)/);

  const highlightsActions = read("src", "features", "highlights", "actions.ts");
  assert.doesNotMatch(highlightsActions, /revalidatePath\("\/", "layout"\)/);

  const remindersActions = read("src", "features", "reminders", "actions.ts");
  assert.doesNotMatch(remindersActions, /revalidatePath\("\/", "layout"\)/);
});

test("AppShell lazy-mounts global dialogs and service worker excludes private API routes", () => {
  const shell = read("src", "components", "layout", "app-shell.tsx");
  assert.match(shell, /<AppDialogs \/>/);
  assert.doesNotMatch(shell, /<SaveResourceDialog \/>/);
  assert.doesNotMatch(shell, /<CreateCollectionDialog \/>/);

  const dialogs = read("src", "components", "layout", "app-dialogs.tsx");
  assert.match(dialogs, /dynamic\(/);
  assert.match(dialogs, /ssr: false/);
  assert.match(dialogs, /mountSave && <SaveResourceDialog \/>/);
  assert.match(dialogs, /mountCollection && <CreateCollectionDialog \/>/);

  const sw = read("public", "sw.js");
  assert.match(sw, /const PRIVATE_PATH_PREFIXES = \["\/api\/", "\/auth\/", "\/share\/"\]/);
  assert.match(sw, /if \(isPrivatePath\(url\.pathname\)\) return;/);
});
