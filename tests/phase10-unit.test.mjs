// MindVault Phase 10 — mobile experience, usability and performance tests
// ---------------------------------------------------------------------------
// Runs with `npm test` without network, database or real credentials.
// Request-timeout behaviour is tested with injected fake fetch functions.

import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  RequestTimeoutError,
  fetchWithTimeout,
  isAbortError,
  isTimeoutError,
  withTimeout,
} from "../src/lib/client-request.ts";
import {
  getNavItemByPath,
  isActiveNavPath,
  mobilePrimaryNavItems,
  mobileSecondaryNavSections,
  navItems,
  navSections,
  sidebarNavSections,
  siteConfig,
} from "../src/lib/site.ts";
import { getNavIcon, navIconMap } from "../src/components/layout/nav-icons.ts";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function readSource(...parts) {
  return readFileSync(join(root, ...parts), "utf8");
}

function sleep(ms) {
  return new Promise((resolvePromise) => setTimeout(resolvePromise, ms));
}

function hangingFetch(onSignal) {
  return (_input, init) => {
    onSignal(init?.signal);
    return new Promise((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => {
        const error = new Error("aborted");
        error.name = "AbortError";
        reject(error);
      });
    });
  };
}

/* ---------------------------------------------------------- client requests */

test("fetchWithTimeout rejects with a timeout error and aborts the request", async () => {
  let seenSignal;
  await assert.rejects(
    fetchWithTimeout(
      "https://example.test/ask",
      { method: "POST" },
      { timeoutMs: 15, fetchImpl: hangingFetch((signal) => (seenSignal = signal)) },
    ),
    (error) => error instanceof RequestTimeoutError && isTimeoutError(error),
  );
  assert.equal(seenSignal.aborted, true);
});

test("fetchWithTimeout keeps a caller abort distinct from a timeout", async () => {
  const controller = new AbortController();
  const promise = fetchWithTimeout(
    "https://example.test/ask",
    {},
    { timeoutMs: 5_000, signal: controller.signal, fetchImpl: hangingFetch(() => {}) },
  );
  controller.abort();
  await assert.rejects(promise, (error) => isAbortError(error) && !isTimeoutError(error));
});

test("fetchWithTimeout aborts immediately when the caller signal is already aborted", async () => {
  const controller = new AbortController();
  controller.abort();
  let called = false;
  const fetchImpl = () => {
    called = true;
    return Promise.resolve(new Response("ok"));
  };
  await assert.rejects(
    fetchWithTimeout(
      "https://example.test",
      {},
      { timeoutMs: 1_000, signal: controller.signal, fetchImpl },
    ),
    (error) => isAbortError(error),
  );
  // The request never starts when the caller already cancelled it.
  assert.equal(called, false);
});

test("fetchWithTimeout resolves a normal response and passes the init through", async () => {
  let seenInit;
  const fakeFetch = async (_input, init) => {
    seenInit = init;
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  };
  const response = await fetchWithTimeout(
    "https://example.test/api",
    { method: "POST", headers: { Accept: "application/json" } },
    { timeoutMs: 1_000, fetchImpl: fakeFetch },
  );
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true });
  assert.equal(seenInit.method, "POST");
  assert.equal(seenInit.headers.Accept, "application/json");
  assert.ok(seenInit.signal instanceof AbortSignal);
});

test("fetchWithTimeout rethrows non-abort network failures unchanged", async () => {
  const networkError = new TypeError("Failed to fetch");
  await assert.rejects(
    fetchWithTimeout(
      "https://example.test",
      {},
      {
        timeoutMs: 1_000,
        fetchImpl: async () => {
          throw networkError;
        },
      },
    ),
    (error) => error === networkError && !isTimeoutError(error),
  );
});

test("withTimeout resolves values and rejects slow promises with a timeout error", async () => {
  assert.equal(await withTimeout(Promise.resolve("done"), 50), "done");
  await assert.rejects(
    withTimeout(
      sleep(50).then(() => "late"),
      5,
      "Taking too long",
    ),
    (error) =>
      error instanceof RequestTimeoutError &&
      error.message === "Taking too long" &&
      isTimeoutError(error),
  );
});

test("withTimeout marks a late rejection as handled so it cannot go unhandled", async () => {
  const late = sleep(20).then(() => {
    throw new Error("late failure");
  });
  await assert.rejects(withTimeout(late, 5), (error) => error instanceof RequestTimeoutError);
  await sleep(40);
});

test("abort and timeout classifiers handle plain values safely", () => {
  assert.equal(isAbortError(null), false);
  assert.equal(isAbortError({ name: "AbortError" }), true);
  assert.equal(isTimeoutError({ name: "TimeoutError" }), true);
  assert.equal(isTimeoutError(new Error("other")), false);
});

/* ---------------------------------------------------------- mobile navigation */

test("mobile bottom bar keeps Home, Library, Search and Ask, with More for the rest", () => {
  const primary = navItems.filter((item) => item.mobilePrimary).map((item) => item.href);
  assert.deepEqual(primary, ["/", "/resources", "/search", "/ask"]);
  assert.equal(
    navItems.some((item) => item.href === "/collections" && item.mobilePrimary),
    false,
  );
  assert.equal(getNavItemByPath("/search")?.label, "Search");
  assert.equal(getNavItemByPath("/resources/abc")?.label, "All Resources");
  assert.equal(getNavItemByPath("/notes")?.label, "Notes");
});

test("Search has a real icon and the app reports Phase 11 version", () => {
  assert.ok(navIconMap.Search);
  assert.notEqual(navIconMap.Search, navIconMap.LayoutDashboard);
  assert.notEqual(getNavIcon("Search"), getNavIcon("not-an-icon"));
  assert.equal(siteConfig.version, "0.11.0");
  assert.match(siteConfig.phase, /Phase 11/);
});

test("mobile navigation uses short labels, marks More active and respects safe areas", () => {
  assert.deepEqual(
    mobilePrimaryNavItems.map((item) => item.mobileLabel ?? item.label),
    ["Home", "Library", "Search", "Ask"],
  );
  assert.deepEqual(
    mobileSecondaryNavSections.map((section) => section.label),
    ["Library", "Knowledge", "Organize", "System"],
  );
  assert.ok(
    mobileSecondaryNavSections.every((section) =>
      section.items.every((item) => !item.mobilePrimary),
    ),
  );

  const source = readSource("src", "components", "layout", "mobile-nav.tsx");
  assert.match(source, /item\.mobileLabel \?\? item\.label/);
  assert.match(source, /const moreActive = !primary\.some/);
  assert.match(source, /aria-expanded=\{moreOpen\}/);
  assert.match(source, /env\(safe-area-inset-bottom\)/);
  assert.match(source, /min-h-11/);
  assert.match(source, /truncate/);
});

test("navigation sections are explicit and active paths use exact segment boundaries", () => {
  // Every item belongs to exactly one section and every section is non-empty.
  const assigned = navSections.flatMap((section) => section.items.map((item) => item.href));
  assert.equal(assigned.length, navItems.length);
  assert.equal(new Set(assigned).size, navItems.length);
  assert.ok(navSections.every((section) => section.items.length > 0));

  // Sidebar keeps Settings out of the scroll list (it lives in the footer).
  assert.deepEqual(
    sidebarNavSections.map((section) => section.label),
    ["Library", "Knowledge", "Assistant", "Organize"],
  );
  assert.equal(
    sidebarNavSections.some((section) => section.items.some((item) => item.href === "/settings")),
    false,
  );

  assert.equal(isActiveNavPath("/", "/"), true);
  assert.equal(isActiveNavPath("/resources", "/"), false);
  assert.equal(isActiveNavPath("/resources/abc", "/resources"), true);
  assert.equal(isActiveNavPath("/resources-old", "/resources"), false);
  assert.equal(isActiveNavPath("/learning", "/learning"), true);
  assert.equal(isActiveNavPath("/settings/ai", "/settings"), true);
  assert.equal(getNavItemByPath("/resources/new")?.href, "/resources");
  assert.equal(getNavItemByPath("/notes/123")?.href, "/notes");
  assert.equal(getNavItemByPath("/unknown"), undefined);
});

test("top bar offers quick save on phones instead of a duplicate search icon", () => {
  const source = readSource("src", "components", "layout", "topbar.tsx");
  assert.match(source, /aria-label="Quick save a link"/);
  assert.match(source, /className="size-10 p-0 sm:h-9 sm:w-auto sm:px-3"/);
  assert.doesNotMatch(source, /hidden h-9 sm:inline-flex/);
});

/* ---------------------------------------------------------- viewport and CSS */

test("viewport opts into safe areas and keyboard resizing", () => {
  const layout = readSource("src", "app", "layout.tsx");
  assert.match(layout, /viewportFit: "cover"/);
  assert.match(layout, /interactiveWidget: "resizes-content"/);
});

test("global CSS prevents mobile overflow, tap delay and iOS focus zoom", () => {
  const css = readSource("src", "app", "globals.css");
  assert.match(css, /overflow-x: clip/);
  assert.match(css, /touch-action: manipulation/);
  assert.match(css, /@media \(max-width: 640px\)/);
  assert.match(css, /input,\s*select,\s*textarea\s*\{\s*font-size: 16px;/);
  assert.match(css, /prefers-reduced-motion: reduce/);
  assert.match(css, /scrollbar-gutter: auto/);
});

/* ---------------------------------------------------------- reliability */

test("resource browser clears loading on failure, keeps errors inline and guards late responses", () => {
  const source = readSource("src", "features", "library", "resource-browser.tsx");
  assert.match(source, /const VIEW_STORAGE_KEY = "mindvault\.resource\.view\.v1"/);
  assert.match(source, /setViewLoaded\(true\)/);
  assert.match(source, /requestId\.current \+= 1/);
  assert.match(source, /Could not reach the library/);
  assert.match(source, /Could not load resources/);
  assert.match(source, /setLoadMoreError\(/);
  assert.match(source, /Try again/);
  assert.match(source, /setLoadingMore\(false\)/);
  assert.match(source, /withTimeout\(/);
  assert.doesNotMatch(source, /from "sonner"/);
});

test("search view bounds load-more requests, gives clear mode text and folds filters on phones", () => {
  const source = readSource("src", "features", "search", "search-view.tsx");
  assert.match(source, /withTimeout\(\s*searchLibraryAction\(inputPayload\),\s*30_000,/);
  assert.match(source, /isTimeoutError\(error\)/);
  assert.match(source, /activeFilterCount/);
  assert.match(source, /aria-controls="search-filters-panel"/);
  assert.match(source, /filtersOpen \? "flex" : "hidden"/);
  assert.match(source, /aria-busy=\{loading\}/);
  assert.doesNotMatch(source, /using your Gemini embeddings/);
  assert.match(source, /embeddings from your active AI provider/);
});

test("Ask view uses a bounded request, keeps the question on timeout and fits phone viewport", () => {
  const source = readSource("src", "features", "ask", "ask-view.tsx");
  assert.match(source, /fetchWithTimeout\(\s*"\/api\/ask"/);
  assert.match(source, /timeoutMs: 60_000,\s*signal: controller\.signal/);
  assert.match(source, /isTimeoutError\(caught\)/);
  assert.match(source, /The assistant took too long to answer/);
  assert.match(source, /h-\[calc\(100dvh-12\.5rem\)\] min-h-\[360px\]/);
  assert.match(source, /prefers-reduced-motion: reduce/);
  assert.match(source, /max-h-48/);
  assert.match(source, /size-10 lg:hidden lg:size-8/);
});

test("notes, highlights and reminders ignore stale responses and clear loading safely", () => {
  const notes = readSource("src", "features", "notes", "notes-view.tsx");
  assert.match(notes, /const requestSeq = React\.useRef\(0\)/);
  assert.match(notes, /seq !== requestSeq\.current\) return/);
  assert.match(notes, /scrollIntoView/);
  assert.match(notes, /max-h-\[45dvh\]/);
  assert.match(notes, /Could not reach your notes/);

  const editor = readSource("src", "features", "notes", "note-editor.tsx");
  assert.match(editor, /className="size-9 sm:size-8"/);

  const highlights = readSource("src", "features", "highlights", "highlights-view.tsx");
  assert.match(highlights, /fetchWithTimeout\(/);
  assert.match(highlights, /timeoutMs: 15_000/);
  assert.match(highlights, /const seq = \+\+requestSeq\.current/);
  assert.match(highlights, /Loading highlights took too long/);

  const reminders = readSource("src", "features", "reminders", "reminders-view.tsx");
  assert.match(reminders, /fetchWithTimeout\(/);
  assert.match(reminders, /timeoutMs: 15_000/);
  assert.match(reminders, /Loading reminders took too long/);
});

test("error boundaries stay honest and recover inside the app shell", () => {
  const rootError = readSource("src", "app", "error.tsx");
  assert.doesNotMatch(rootError, /demo library/i);
  assert.match(rootError, /Something went wrong/);
  assert.match(rootError, /onRetry=\{reset\}/);

  assert.equal(existsSync(join(root, "src", "app", "(app)", "error.tsx")), true);
  const appError = readSource("src", "app", "(app)", "error.tsx");
  assert.match(appError, /This page could not load/);
  assert.match(appError, /contained/);
  assert.match(appError, /onRetry=\{reset\}/);

  const errorState = readSource("src", "components", "shared", "error-state.tsx");
  assert.match(errorState, /onClick=\{onRetry\}/);
  assert.match(errorState, /Try again/);
  assert.match(errorState, /Back to overview/);
});

test("responsive layout polish for settings, tabs, collections and detail pages", () => {
  const tabs = readSource("src", "components", "ui", "tabs.tsx");
  assert.match(tabs, /flex-wrap items-center/);
  assert.match(tabs, /sm:h-7/);

  const settings = readSource("src", "features", "settings", "settings-view.tsx");
  assert.doesNotMatch(settings, /Phase 5/);
  assert.match(settings, /v\{siteConfig\.version\}/);

  const detail = readSource("src", "features", "library", "resource-detail.tsx");
  assert.match(detail, /rounded-2xl border p-4 sm:p-6/);
  assert.match(detail, /loading="lazy"/);
  assert.match(detail, /flex-1 sm:flex-none/);

  const collectionDetail = readSource("src", "features", "collections", "collection-detail.tsx");
  assert.match(collectionDetail, /break-words sm:text-2xl/);
  const collectionCard = readSource("src", "features", "collections", "collection-card.tsx");
  assert.match(collectionCard, /line-clamp-2 text-base font-semibold tracking-tight break-words/);
});

test("package version matches Phase 11 and the dependency set is unchanged", () => {
  const pkg = JSON.parse(readSource("package.json"));
  assert.equal(pkg.version, "0.11.0");
  assert.deepEqual(Object.keys(pkg.dependencies).sort(), [
    "@google/genai",
    "@hookform/resolvers",
    "@radix-ui/react-dialog",
    "@radix-ui/react-dropdown-menu",
    "@radix-ui/react-label",
    "@radix-ui/react-progress",
    "@radix-ui/react-separator",
    "@radix-ui/react-slot",
    "@radix-ui/react-switch",
    "@radix-ui/react-tabs",
    "@radix-ui/react-tooltip",
    "@supabase/ssr",
    "@supabase/supabase-js",
    "class-variance-authority",
    "clsx",
    "lucide-react",
    "next",
    "next-themes",
    "react",
    "react-dom",
    "react-hook-form",
    "sharp",
    "sonner",
    "tailwind-merge",
    "zod",
  ]);
});
