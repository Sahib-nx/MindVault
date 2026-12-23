// MindVault Phase 8 unit and static security tests
// ---------------------------------------------------------------------------
// Runs with `npm test` without network, database or real credentials.
// Live Supabase/integration tests remain in the *-flows.test.mjs files and are
// skipped when TEST_SUPABASE_* is not configured.

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import * as manifestModule from "../src/app/manifest.ts";
import {
  MAX_SHARE_EXPIRY_DAYS,
  SHARE_EXPIRY_OPTIONS,
  SHARE_TOKEN_LENGTH,
  SHARE_TOKEN_RE,
  buildSharePath,
  computeShareExpiry,
  getShareStatus,
  isValidExpiryDays,
  isValidShareToken,
  parsePublicSharedResourceRow,
  shareExpiryDaysFromOption,
} from "../src/features/sharing/share-core.ts";
import { generateShareToken, hashShareToken } from "../src/features/sharing/token.ts";
import { createShareInputSchema, revokeShareInputSchema } from "../src/features/sharing/schemas.ts";
import {
  checkShareViewRateLimit,
  shareClientKeyFromHeaders,
} from "../src/features/sharing/rate-limit.ts";
import { resetRateLimiter } from "../src/lib/ai/rate-limit.ts";
import { isPublicPath, isSessionFreePath } from "../src/lib/supabase/public-routes.ts";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const MIGRATIONS_ROOT = join(REPO_ROOT, "supabase", "migrations");
const PHASE8_MIGRATION = "20261222015000_phase8_sharing_hardening.sql";
const CORRECTIVE_MIGRATION = "20261222016000_corrective_hardening.sql";
const RESOURCE_ID = "11111111-1111-4111-8111-111111111111";
const OTHER_ID = "22222222-2222-4222-8222-222222222222";

function readSource(...segments) {
  return readFileSync(join(REPO_ROOT, ...segments), "utf8");
}

const PHASE8_SQL = readFileSync(join(MIGRATIONS_ROOT, PHASE8_MIGRATION), "utf8");

/* ------------------------------------------------------------ PWA manifest */

test("manifest is installable with required metadata, icons and standalone display", () => {
  const exported = manifestModule.default;
  const manifest = typeof exported === "function" ? exported : exported.default;
  const m = manifest();
  assert.equal(m.short_name, "MindVault");
  assert.match(m.name, /MindVault/);
  assert.equal(m.start_url, "/");
  assert.equal(m.scope, "/");
  assert.equal(m.display, "standalone");
  assert.match(m.background_color, /^#[0-9a-f]{6}$/i);
  assert.match(m.theme_color, /^#[0-9a-f]{6}$/i);
  assert.ok(m.description && m.description.length > 10);
  assert.ok(Array.isArray(m.icons));
  const iconSizes = new Set(m.icons.map((icon) => `${icon.sizes}:${icon.purpose}`));
  assert.ok(iconSizes.has("192x192:any"));
  assert.ok(iconSizes.has("512x512:any"));
  assert.ok(iconSizes.has("512x512:maskable"));
  for (const icon of m.icons) {
    assert.equal(icon.type, "image/png");
    assert.ok(icon.src.startsWith("/icons/"));
  }
});

test("generated PWA icons are real PNG files with the expected dimensions", () => {
  const expected = {
    "icon-192.png": 192,
    "icon-512.png": 512,
    "icon-maskable-512.png": 512,
    "apple-touch-icon.png": 180,
  };
  const pngSignature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  for (const [name, size] of Object.entries(expected)) {
    const file = join(REPO_ROOT, "public", "icons", name);
    assert.ok(existsSync(file), `${name} exists`);
    const bytes = readFileSync(file);
    assert.ok(bytes.length > 500, `${name} has content`);
    pngSignature.forEach((value, index) => assert.equal(bytes[index], value));
    assert.equal(bytes.readUInt32BE(16), size, `${name} width`);
    assert.equal(bytes.readUInt32BE(20), size, `${name} height`);
  }
});

test("root metadata wires the manifest, icons and iOS standalone support", () => {
  const layout = readSource("src", "app", "layout.tsx");
  assert.match(layout, /manifest:\s*"\/manifest\.webmanifest"/);
  assert.match(layout, /\/icons\/icon-192\.png/);
  assert.match(layout, /\/icons\/icon-512\.png/);
  assert.match(layout, /apple:\s*\[[\s\S]*apple-touch-icon\.png/);
  assert.match(layout, /appleWebApp:\s*\{[\s\S]*capable:\s*true/);
  assert.match(layout, /statusBarStyle:\s*"black-translucent"/);
  assert.match(layout, /themeColor:/);
  assert.match(readSource("src", "components", "providers.tsx"), /<PwaManager \/>/);
  assert.match(readSource("src", "components", "providers.tsx"), /<InstallPrompt \/>/);
});

test("public share view shows the original URL and keeps private fields out of its props", () => {
  const view = readSource("src", "features", "sharing", "public-share-view.tsx");
  assert.match(view, /Original URL/);
  assert.match(view, /href=\{resource\.url\}/);
  assert.match(view, /resource\.title/);
  assert.match(view, /resource\.description/);
  assert.match(view, /resource\.type/);
  assert.match(view, /resource\.platform/);
  const type = readSource("src", "features", "sharing", "types.ts");
  const publicInterface = type.slice(
    type.indexOf("export interface PublicSharedResource"),
    type.indexOf("export interface CreatedShareResult"),
  );
  for (const forbidden of ["userId", "user_id", "notes", "highlights", "email", "token"]) {
    assert.equal(publicInterface.includes(forbidden), false, `public type omits ${forbidden}`);
  }
});

/* ----------------------------------------------------------- service worker */

test("service worker caches only allowlisted static assets and offline fallback", () => {
  const sw = readSource("public", "sw.js");
  assert.match(sw, /CACHE_VERSION/);
  assert.match(sw, /CACHE_PREFIX/);
  assert.match(sw, /OFFLINE_URL = "\/offline"/);
  assert.match(
    sw,
    /ALLOWED_STATIC_PREFIXES = \["\/_next\/static\/", "\/icons\/", "\/thumbnails\/"\]/,
  );
  assert.match(sw, /PRIVATE_PATH_PREFIXES = \["\/api\/", "\/auth\/", "\/share\/"\]/);
  assert.match(sw, /request\.method !== "GET"/);
  assert.match(sw, /url\.origin !== self\.location\.origin/);
  assert.match(sw, /isPrivatePath\(url\.pathname\)/);
  assert.match(sw, /keys[\s\S]*startsWith\(CACHE_PREFIX\)[\s\S]*caches\.delete/);
  assert.match(sw, /clients\.claim\(\)/);
  assert.match(sw, /SKIP_WAITING/);

  const navigateBranch = sw.slice(
    sw.indexOf('if (request.mode === "navigate")'),
    sw.indexOf("if (!isAllowedStaticPath(url.pathname))"),
  );
  assert.ok(navigateBranch.length > 0);
  assert.match(navigateBranch, /return await fetch\(request\)/);
  assert.match(navigateBranch, /cache\.match\(OFFLINE_URL\)/);
  assert.doesNotMatch(navigateBranch, /cache\.put/, "navigations are never stored");
  assert.match(navigateBranch, /503/);

  const staticBranch = sw.slice(sw.indexOf("if (!isAllowedStaticPath(url.pathname))"));
  assert.match(staticBranch, /cache\.put\(request, response\.clone\(\)\)/);
  assert.match(staticBranch, /response\.type === "basic"/);

  assert.doesNotMatch(sw, /supabase/i);
  assert.doesNotMatch(sw, /localStorage|indexedDB/);
  assert.doesNotMatch(sw, /authorization/i);
});

test("service worker registration and update UI are production-only and explicit", () => {
  const manager = readSource("src", "components", "pwa", "pwa-manager.tsx");
  assert.match(manager, /process\.env\.NODE_ENV !== "production"/);
  assert.match(manager, /navigator\.serviceWorker\.register\("\/sw\.js",\s*\{\s*scope: "\/" \}\)/);
  assert.match(manager, /updatefound/);
  assert.match(manager, /statechange/);
  assert.match(manager, /postMessage\(\{ type: "SKIP_WAITING" \}\)/);
  assert.match(manager, /controllerchange/);
  assert.match(manager, /Reload to update/);
  assert.match(manager, /role="status"/);
  assert.doesNotMatch(manager, /toast\./);
});

test("install prompt appears only on beforeinstallprompt, respects standalone and never fakes success", () => {
  const prompt = readSource("src", "components", "pwa", "install-prompt.tsx");
  assert.match(prompt, /beforeinstallprompt/);
  assert.match(prompt, /event\.preventDefault\(\)/);
  assert.match(prompt, /appinstalled/);
  assert.match(prompt, /display-mode: standalone/);
  assert.match(prompt, /navigator[\s\S]*\.standalone/);
  assert.match(prompt, /DISMISS_KEY = "mindvault\.pwa\.install-dismissed"/);
  assert.match(prompt, /localStorage\.setItem\(DISMISS_KEY, "1"\)/);
  assert.match(prompt, /localStorage\.getItem\(DISMISS_KEY\)/);
  assert.match(prompt, /promptEvent\.prompt\(\)/);
  assert.match(prompt, /userChoice/);
  assert.match(prompt, /if \(!visible \|\| !promptEvent/);
  assert.match(prompt, /aria-label="Install MindVault"/);
  assert.match(prompt, /aria-label="Dismiss install prompt"/);
  assert.match(prompt, /pathname\.startsWith\("\/share\/"\)/);
  assert.doesNotMatch(prompt, /toast\.success/);
  assert.doesNotMatch(prompt, /Installed successfully|Successfully installed/i);
});

test("offline page is public, accessible, index-blocked and honest about online-only data", () => {
  const offline = readSource("src", "app", "offline", "page.tsx");
  assert.match(offline, /robots:\s*\{[\s\S]*index:\s*false[\s\S]*follow:\s*false/);
  assert.match(offline, /PublicShell/);
  assert.match(offline, /You&apos;re offline/);
  assert.match(offline, /needs an internet connection/);
  assert.match(offline, /not stored on this device for[\s\S]*offline reading/);
  assert.match(offline, /no private library content is cached/i);
  assert.doesNotMatch(offline, /AppShell|Sidebar|LibraryProvider/);
  assert.match(
    readSource("src", "components", "pwa", "offline-retry-button.tsx"),
    /window\.location\.reload\(\)/,
  );
  assert.match(readSource("src", "components", "layout", "public-shell.tsx"), /id="main-content"/);
});

/* -------------------------------------------------------------- sharing core */

test("share tokens are 256-bit random base64url values and only hashes are derived", () => {
  assert.equal(SHARE_TOKEN_LENGTH, 43);
  assert.equal(SHARE_TOKEN_RE.test(generateShareToken().token), true);

  const seen = new Set();
  for (let index = 0; index < 100; index += 1) {
    const { token, tokenHash } = generateShareToken();
    assert.equal(token.length, SHARE_TOKEN_LENGTH);
    assert.equal(isValidShareToken(token), true);
    assert.equal(tokenHash.length, 64);
    assert.match(tokenHash, /^[0-9a-f]{64}$/);
    assert.equal(tokenHash, createHash("sha256").update(token, "utf8").digest("hex"));
    assert.notEqual(tokenHash, token);
    assert.notEqual(tokenHash, hashShareToken(`${token}x`));
    seen.add(token);
  }
  assert.equal(seen.size, 100);

  for (const bad of [
    "",
    "short",
    "a".repeat(42),
    "a".repeat(44),
    `${"a".repeat(42)}=`,
    `${"a".repeat(42)}+`,
    `${"a".repeat(42)}/`,
    ` ${"a".repeat(43)}`,
    "a".repeat(43) + " ",
    "../".repeat(15),
  ]) {
    assert.equal(isValidShareToken(bad), false, `rejects ${JSON.stringify(bad)}`);
  }
  assert.equal(isValidShareToken(null), false);
  assert.equal(isValidShareToken(undefined), false);

  const { token } = generateShareToken();
  assert.equal(buildSharePath(token), `/share/${token}`);
});

test("share expiry and status helpers enforce bounds and treat revoked as final", () => {
  assert.equal(MAX_SHARE_EXPIRY_DAYS, 365);
  assert.deepEqual(
    SHARE_EXPIRY_OPTIONS.map((option) => [option.value, option.days]),
    [
      ["never", null],
      ["1", 1],
      ["7", 7],
      ["30", 30],
    ],
  );
  assert.equal(shareExpiryDaysFromOption("never"), null);
  assert.equal(shareExpiryDaysFromOption("7"), 7);
  assert.equal(shareExpiryDaysFromOption("unknown"), null);

  const now = new Date("2026-12-22T00:00:00.000Z");
  assert.equal(computeShareExpiry(null, now), null);
  assert.equal(computeShareExpiry(1, now), "2026-12-23T00:00:00.000Z");
  assert.equal(computeShareExpiry(7, now), "2026-12-29T00:00:00.000Z");
  assert.equal(computeShareExpiry(30, now), "2027-01-21T00:00:00.000Z");
  assert.equal(isValidExpiryDays(365), true);
  for (const bad of [0, -1, 366, 1.5, Number.NaN]) {
    assert.equal(isValidExpiryDays(bad), false);
    assert.throws(() => computeShareExpiry(bad, now), RangeError);
  }

  const nowMs = Date.parse("2026-12-22T12:00:00.000Z");
  assert.equal(getShareStatus({ expiresAt: null, revokedAt: null }, nowMs), "active");
  assert.equal(
    getShareStatus({ expiresAt: "2026-12-22T12:00:01.000Z", revokedAt: null }, nowMs),
    "active",
  );
  assert.equal(
    getShareStatus({ expiresAt: "2026-12-22T12:00:00.000Z", revokedAt: null }, nowMs),
    "expired",
  );
  assert.equal(
    getShareStatus({ expiresAt: "2026-12-21T12:00:00.000Z", revokedAt: null }, nowMs),
    "expired",
  );
  assert.equal(getShareStatus({ expiresAt: "not-a-date", revokedAt: null }, nowMs), "expired");
  assert.equal(
    getShareStatus(
      { expiresAt: "2026-12-22T13:00:00.000Z", revokedAt: "2026-12-22T11:00:00.000Z" },
      nowMs,
    ),
    "revoked",
  );
});

test("public share row parser whitelists fields and rejects unsafe URLs", () => {
  const parsed = parsePublicSharedResourceRow({
    title: "  Good read  ",
    url: "https://example.com/article?x=1",
    description: "  Useful notes  ",
    resource_type: "article",
    platform: "website",
    user_id: OTHER_ID,
    email: "owner@example.test",
    token_hash: "a".repeat(64),
    notes: "private",
  });
  assert.deepEqual(Object.keys(parsed).sort(), ["description", "platform", "title", "type", "url"]);
  assert.equal(parsed.title, "Good read");
  assert.equal(parsed.url, "https://example.com/article?x=1");
  assert.equal(parsed.description, "Useful notes");
  assert.equal(parsed.type, "article");
  assert.equal(parsed.platform, "website");
  assert.equal("user_id" in parsed, false);
  assert.equal("token_hash" in parsed, false);

  assert.deepEqual(
    parsePublicSharedResourceRow({
      title: "",
      url: "http://example.com",
      description: "   ",
      resource_type: "unknown",
      platform: "unknown",
    }),
    {
      title: "Untitled resource",
      url: "http://example.com/",
      description: null,
      type: "article",
      platform: null,
    },
  );
  assert.equal(
    parsePublicSharedResourceRow({ title: "x".repeat(600), url: "https://example.com" }).title
      .length,
    500,
  );

  for (const url of [
    "javascript:alert(1)",
    "data:text/html,<script>alert(1)</script>",
    "ftp://example.com/file",
    "/relative/path",
    "https://user:pass@example.com/",
    "https://localhost",
    "",
    "https://example.com/" + "a".repeat(2050),
  ]) {
    assert.equal(
      parsePublicSharedResourceRow({ title: "Title", url, resource_type: "article" }),
      null,
      `rejects ${url.slice(0, 40)}`,
    );
  }
  assert.equal(parsePublicSharedResourceRow(null), null);
  assert.equal(parsePublicSharedResourceRow([]), null);
  assert.equal(parsePublicSharedResourceRow("not-an-object"), null);
});

test("share schemas validate ids/expiry and strip client-owned fields", () => {
  assert.equal(createShareInputSchema.safeParse({ resourceId: RESOURCE_ID }).success, true);
  const parsed = createShareInputSchema.parse({
    resourceId: RESOURCE_ID,
    expiresInDays: 7,
    userId: OTHER_ID,
    token: "attacker-token",
    tokenHash: "b".repeat(64),
  });
  assert.deepEqual(Object.keys(parsed).sort(), ["expiresInDays", "resourceId"]);
  assert.equal(parsed.expiresInDays, 7);
  assert.equal("userId" in parsed, false);
  assert.equal("token" in parsed, false);
  assert.equal("tokenHash" in parsed, false);

  assert.equal(createShareInputSchema.parse({ resourceId: RESOURCE_ID }).expiresInDays, null);
  for (const days of [1, 30, 365, null]) {
    assert.equal(
      createShareInputSchema.safeParse({ resourceId: RESOURCE_ID, expiresInDays: days }).success,
      true,
    );
  }
  for (const bad of [
    { resourceId: "not-a-uuid" },
    { resourceId: RESOURCE_ID, expiresInDays: 0 },
    { resourceId: RESOURCE_ID, expiresInDays: -5 },
    { resourceId: RESOURCE_ID, expiresInDays: 366 },
    { resourceId: RESOURCE_ID, expiresInDays: 1.5 },
    { resourceId: RESOURCE_ID, expiresInDays: "7" },
  ]) {
    assert.equal(createShareInputSchema.safeParse(bad).success, false);
  }

  assert.equal(revokeShareInputSchema.safeParse({ id: RESOURCE_ID }).success, true);
  assert.equal(revokeShareInputSchema.safeParse({ id: "bad" }).success, false);
  assert.equal(
    revokeShareInputSchema.safeParse({ id: RESOURCE_ID, user_id: OTHER_ID }).data.user_id,
    undefined,
  );
});

test("public share rate limiter caps requests per client window", () => {
  resetRateLimiter();
  const now = 1_800_000_000_000;
  for (let index = 0; index < 60; index += 1) {
    const result = checkShareViewRateLimit("203.0.113.5", now);
    assert.equal(result.allowed, true, `request ${index + 1} allowed`);
  }
  const blocked = checkShareViewRateLimit("203.0.113.5", now);
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.retryAfterMs, 60_000);
  assert.equal(checkShareViewRateLimit("198.51.100.9", now).allowed, true);
  assert.equal(checkShareViewRateLimit("203.0.113.5", now + 60_001).allowed, true);

  assert.equal(
    shareClientKeyFromHeaders((name) =>
      name === "x-forwarded-for" ? "203.0.113.5, 10.0.0.1" : null,
    ),
    "203.0.113.5",
  );
  assert.equal(
    shareClientKeyFromHeaders((name) => (name === "x-real-ip" ? "198.51.100.4" : null)),
    "198.51.100.4",
  );
  assert.equal(
    shareClientKeyFromHeaders(() => null),
    "unknown",
  );
  assert.equal(shareClientKeyFromHeaders(() => "x".repeat(200)).length, 120);
  resetRateLimiter();
});

test("public share rate limiter stays bounded under many client keys", () => {
  resetRateLimiter();
  const now = 1_800_000_000_000;
  for (let index = 0; index < 60; index += 1) {
    checkShareViewRateLimit("oldest-client", now);
  }
  assert.equal(checkShareViewRateLimit("oldest-client", now).allowed, false);

  for (let index = 0; index < 5100; index += 1) {
    checkShareViewRateLimit(`client-${index}`, now);
  }
  assert.equal(
    checkShareViewRateLimit("oldest-client", now).allowed,
    true,
    "oldest bucket was evicted so memory stays bounded",
  );
  resetRateLimiter();
});

/* ------------------------------------------------------- sharing SQL/security */

test("Phase 8 migration is ordered after Phase 7 and adds a hash-only owner-scoped share table", () => {
  const files = readdirSync(MIGRATIONS_ROOT)
    .filter((name) => name.endsWith(".sql"))
    .sort();
  assert.ok(files.indexOf(PHASE8_MIGRATION) < files.indexOf(CORRECTIVE_MIGRATION));
  assert.ok(
    files.indexOf(CORRECTIVE_MIGRATION) < files.length - 1,
    "a later migration follows the corrective migration",
  );

  const tableStart = PHASE8_SQL.indexOf("create table if not exists public.resource_shares (");
  const tableEnd = PHASE8_SQL.indexOf("comment on table public.resource_shares");
  assert.ok(tableStart >= 0 && tableEnd > tableStart);
  const tableDdl = PHASE8_SQL.slice(tableStart, tableEnd);

  assert.match(tableDdl, /token_hash text not null/);
  assert.match(
    tableDdl,
    /constraint resource_shares_token_hash_format\s+check \(token_hash ~ '\^\[0-9a-f\]\{64\}\$'\)/,
  );
  assert.match(tableDdl, /constraint resource_shares_token_hash_key\s+unique \(token_hash\)/);
  assert.match(
    tableDdl,
    /foreign key \(resource_id, user_id\)\s+references public\.resources \(id, user_id\)\s+on delete cascade/,
  );
  assert.match(tableDdl, /expires_at timestamptz/);
  assert.match(tableDdl, /revoked_at timestamptz/);
  assert.doesNotMatch(tableDdl, /raw_token/);
  assert.doesNotMatch(tableDdl, /\btoken\s+text/);

  // Phase 8 must not modify earlier tables, policies or data.
  assert.doesNotMatch(
    PHASE8_SQL,
    /alter table public\.(resources|collections|profiles|user_settings|tags|resource_collections|resource_tags|notes|highlights|highlight_tags|resource_reminders|resource_views|user_ai_credentials|resource_search_index|resource_embeddings|embedding_jobs|ai_conversations|ai_messages)\b/i,
  );
  assert.doesNotMatch(PHASE8_SQL, /drop table/i);
  assert.doesNotMatch(PHASE8_SQL, /delete from/i);
});

test("resource_shares enables RLS, owner-only policies and least-privilege column grants", () => {
  assert.match(PHASE8_SQL, /alter table public\.resource_shares enable row level security;/);
  assert.match(
    PHASE8_SQL,
    /revoke all on table public\.resource_shares from public, anon, authenticated, service_role;/,
  );
  assert.match(
    PHASE8_SQL,
    /grant select \(id, user_id, resource_id, expires_at, revoked_at, created_at\)\s+on table public\.resource_shares to authenticated;/,
  );
  assert.match(
    PHASE8_SQL,
    /grant insert \(user_id, resource_id, token_hash, expires_at\)\s+on table public\.resource_shares to authenticated;/,
  );
  assert.match(
    PHASE8_SQL,
    /grant update \(revoked_at\)\s+on table public\.resource_shares to authenticated;/,
  );
  assert.doesNotMatch(PHASE8_SQL, /grant select on table public\.resource_shares/i);
  assert.doesNotMatch(PHASE8_SQL, /grant .* on table public\.resource_shares to (anon|public)/i);
  assert.doesNotMatch(PHASE8_SQL, /grant delete/i);

  const selectGrant = PHASE8_SQL.match(
    /grant select \(([^)]+)\)\s+on table public\.resource_shares/,
  );
  assert.ok(selectGrant);
  assert.equal(selectGrant[1].includes("token_hash"), false, "owners cannot read token hashes");

  assert.match(
    PHASE8_SQL,
    /drop policy if exists "resource_shares_select_own" on public\.resource_shares;/,
  );
  assert.match(
    PHASE8_SQL,
    /create policy "resource_shares_select_own"[\s\S]*for select[\s\S]*to authenticated[\s\S]*using \(user_id = \(select auth\.uid\(\)\)\);/,
  );
  assert.match(
    PHASE8_SQL,
    /create policy "resource_shares_insert_own"[\s\S]*for insert[\s\S]*to authenticated[\s\S]*with check \([\s\S]*user_id = \(select auth\.uid\(\)\)[\s\S]*exists \([\s\S]*from public\.resources r[\s\S]*r\.id = resource_id and r\.user_id = \(select auth\.uid\(\)\)/,
  );
  assert.match(
    PHASE8_SQL,
    /create policy "resource_shares_update_own"[\s\S]*for update[\s\S]*to authenticated[\s\S]*using \(user_id = \(select auth\.uid\(\)\) and revoked_at is null\)[\s\S]*with check \(user_id = \(select auth\.uid\(\)\)\);/,
  );
  assert.doesNotMatch(PHASE8_SQL, /for delete/i);
  assert.match(PHASE8_SQL, /create index if not exists resource_shares_owner_created_idx/);
  assert.match(PHASE8_SQL, /create index if not exists resource_shares_resource_owner_idx/);
});

test("public share RPC returns only whitelisted fields for active, non-revoked links", () => {
  const fnStart = PHASE8_SQL.indexOf(
    "create or replace function public.get_shared_resource(p_token_hash text)",
  );
  const fnEnd = PHASE8_SQL.indexOf("comment on function public.get_shared_resource");
  assert.ok(fnStart >= 0 && fnEnd > fnStart);
  const fnSql = PHASE8_SQL.slice(fnStart, fnEnd);

  const returnsMatch = fnSql.match(/returns table \(([\s\S]*?)\)\s*language/);
  assert.ok(returnsMatch, "returns table block present");
  const outputColumns = returnsMatch[1]
    .split(",")
    .map((part) => part.trim().split(/\s+/)[0])
    .filter(Boolean)
    .sort();
  assert.deepEqual(outputColumns, ["description", "platform", "resource_type", "title", "url"]);

  assert.match(fnSql, /stable/);
  assert.match(fnSql, /security definer/);
  assert.match(fnSql, /set search_path = ''/);
  assert.match(fnSql, /p_token_hash ~ '\^\[0-9a-f\]\{64\}\$'/);
  assert.match(fnSql, /s\.token_hash = p_token_hash/);
  assert.match(fnSql, /s\.revoked_at is null/);
  assert.match(fnSql, /s\.expires_at is null or s\.expires_at > now\(\)/);
  assert.match(fnSql, /r\.id = s\.resource_id[\s\S]*r\.user_id = s\.user_id/);
  assert.match(fnSql, /limit 1/);

  for (const forbidden of [
    "notes",
    "highlights",
    "resource_collections",
    "resource_tags",
    "collections",
    "profiles",
    "ai_conversations",
    "user_ai_credentials",
    "email",
  ]) {
    assert.equal(fnSql.includes(forbidden), false, `RPC must not reference ${forbidden}`);
  }

  assert.match(
    PHASE8_SQL,
    /revoke all on function public\.get_shared_resource\(text\)\s+from public, anon, authenticated, service_role;/,
  );
  assert.match(
    PHASE8_SQL,
    /grant execute on function public\.get_shared_resource\(text\) to anon, authenticated;/,
  );
  assert.doesNotMatch(
    PHASE8_SQL,
    /grant execute on function public\.get_shared_resource\(text\) to .*service_role/,
  );
});

/* ---------------------------------------------------------- sharing app layer */

test("sharing actions derive identity server-side, store only hashes and never delete resources", () => {
  const actions = readSource("src", "features", "sharing", "actions.ts");
  assert.match(actions, /^"use server";/);
  assert.match(actions, /supabase\.auth\.getClaims\(\)/);
  assert.match(actions, /const userId = data\?\.claims\?\.sub/);
  assert.doesNotMatch(actions, /input\.(userId|user_id)|parsed\.data\.(userId|user_id)/);
  assert.match(actions, /generateShareToken\(\)/);
  assert.match(actions, /token_hash: tokenHash/);
  assert.doesNotMatch(actions, /token:\s*token\b/);
  assert.match(
    actions,
    /\.insert\(\{[\s\S]*user_id: userId,[\s\S]*resource_id: parsed\.data\.resourceId,[\s\S]*token_hash: tokenHash/,
  );
  assert.match(actions, /\.select\("id, expires_at, created_at"\)/);
  assert.match(actions, /sharePath: buildSharePath\(token\)/);
  const createReturn = actions.slice(actions.indexOf("return {\n    ok: true,\n    data: {"));
  assert.ok(createReturn.length > 0);
  assert.doesNotMatch(createReturn, /tokenHash|token_hash/);
  assert.match(createReturn, /sharePath: buildSharePath\(token\)/);
  assert.match(actions, /\.eq\("user_id", userId\)/);
  assert.match(actions, /\.update\(\{ revoked_at: new Date\(\)\.toISOString\(\) \}\)/);
  assert.match(actions, /\.is\("revoked_at", null\)/);
  assert.match(actions, /\.select\("id, resource_id, revoked_at"\)/);
  assert.doesNotMatch(actions, /createAdminClient|SUPABASE_SECRET_KEY/);
  assert.doesNotMatch(actions, /\.delete\(\)/);
  assert.doesNotMatch(actions, /console\.(log|error)/);
  assert.match(actions, /revalidatePath\("\/shares"\)/);
});

test("sharing queries never select token hashes and degrade safely before migration", () => {
  const queries = readSource("src", "features", "sharing", "queries.ts");
  assert.match(queries, /^import "server-only";/);
  assert.match(queries, /\.select\("id, resource_id, expires_at, revoked_at, created_at"\)/);
  assert.doesNotMatch(queries, /token_hash/);
  assert.equal(queries.includes('select("*"'), false);
  assert.match(queries, /isMissingSharingStorageError\(error\)\) return \[\]/);
  assert.match(queries, /\.eq\("user_id", userId\)/);
  assert.match(queries, /\.limit\(100\)/);
});

test("public share lookup uses the anonymous client, hashes the token and returns safe rows", () => {
  const publicClient = readSource("src", "lib", "supabase", "public.ts");
  assert.match(publicClient, /^import "server-only";/);
  assert.match(publicClient, /getSupabasePublicConfig/);
  assert.match(publicClient, /persistSession: false/);
  assert.match(publicClient, /autoRefreshToken: false/);
  assert.match(publicClient, /detectSessionInUrl: false/);
  assert.doesNotMatch(publicClient, /SUPABASE_SECRET_KEY|getSupabaseAdminConfig|cookies/);

  const publicQueries = readSource("src", "features", "sharing", "public-queries.ts");
  assert.match(publicQueries, /createPublicSupabaseClient\(\)/);
  assert.match(publicQueries, /hashShareToken\(rawToken\)/);
  assert.match(
    publicQueries,
    /\.rpc\("get_shared_resource",\s*\{\s*p_token_hash: tokenHash,\s*\}\)/,
  );
  assert.match(publicQueries, /parsePublicSharedResourceRow\(rows\[0\] \?\? null\)/);
  assert.doesNotMatch(publicQueries, /createAdminClient|SUPABASE_SECRET_KEY|createClient\(\)/);
  assert.doesNotMatch(publicQueries, /error\.message/);
});

test("public share page is generic on failure, rate-limited, noindex and never uses private data", () => {
  const page = readSource("src", "app", "share", "[token]", "page.tsx");
  assert.match(page, /headers\(\)/);
  assert.match(page, /checkShareViewRateLimit/);
  assert.match(page, /shareClientKeyFromHeaders/);
  assert.match(page, /isValidShareToken\(token\)/);
  assert.match(page, /getPublicSharedResource\(token\)/);
  assert.match(page, /catch\s*\{\s*resource = null;/);
  assert.match(
    page,
    /resource \? <PublicShareView resource=\{resource\} \/> : <PublicShareUnavailable \/>/,
  );
  assert.match(page, /robots:\s*\{[\s\S]*index:\s*false[\s\S]*follow:\s*false/);
  assert.match(page, /dynamic = "force-dynamic"/);
  assert.doesNotMatch(
    page,
    /createAdminClient|SUPABASE_SECRET_KEY|AppShell|Sidebar|LibraryProvider/,
  );

  const view = readSource("src", "features", "sharing", "public-share-view.tsx");
  assert.match(view, /Shared from MindVault/);
  assert.match(view, /read-only shared MindVault resource/);
  assert.match(view, /not included/);
  assert.match(view, /target="_blank" rel="noopener noreferrer nofollow"/);
  assert.match(view, /This shared link is unavailable/);
  assert.doesNotMatch(view, /dangerouslySetInnerHTML/);
  assert.doesNotMatch(view, /email|ownerName|profile|notes\b|highlights\b/);
});

/* --------------------------------------------------------- sharing UI/access */

test("resource share panel is accessible, private-by-default and shows the link only once", () => {
  const panel = readSource("src", "features", "sharing", "resource-share-panel.tsx");
  assert.match(panel, /^"use client";/);
  assert.match(panel, /htmlFor="share-expiry"/);
  assert.match(panel, /id="share-expiry"/);
  assert.match(panel, /Sharing is off by default/);
  assert.match(panel, /shown once/);
  assert.match(panel, /only a hash of the link token is stored/);
  assert.match(panel, /role="alert"/);
  assert.match(panel, /role="status"\s+aria-live="polite"/);
  assert.match(panel, /navigator\.clipboard\?\.writeText/);
  assert.match(panel, /Could not copy automatically/);
  assert.match(panel, /<ConfirmDialog/);
  assert.match(panel, /aria-label=\{`Revoke share link created/);
  assert.match(panel, /router\.refresh\(\)/);
  assert.doesNotMatch(panel, /localStorage|sessionStorage|dangerouslySetInnerHTML/);
  assert.doesNotMatch(panel, /window\.confirm|window\.alert/);
  assert.doesNotMatch(panel, /tokenHash|token_hash/);

  const manager = readSource("src", "features", "sharing", "shared-links-manager.tsx");
  assert.match(manager, /EmptyState/);
  assert.match(manager, /ConfirmDialog/);
  assert.match(manager, /aria-label=\{`Revoke share link for/);
  assert.match(manager, /router\.refresh\(\)/);
  assert.doesNotMatch(manager, /tokenHash|token_hash/);
});

test("sharing is wired into navigation, resource detail and the management page", () => {
  const site = readSource("src", "lib", "site.ts");
  assert.match(site, /label: "Shared links"/);
  assert.match(site, /href: "\/shares"/);
  assert.match(site, /icon: "Share2"/);
  assert.match(site, /version: "0\.11\.0"/);
  assert.match(site, /Phase 11/);
  assert.match(readSource("src", "components", "layout", "nav-icons.ts"), /Share2/);

  const resourcePage = readSource("src", "app", "(app)", "resources", "[id]", "page.tsx");
  assert.match(resourcePage, /getResourceShares\(resourceId\)/);
  assert.match(resourcePage, /key=\{resource\.id\}/);
  assert.match(
    resourcePage,
    /<ResourceSharePanel key=\{resource\.id\} resourceId=\{resource\.id\} initialShares=\{shares\} \/>/,
  );
  assert.match(resourcePage, /getNotesForResource/);
  assert.match(resourcePage, /getHighlightsForResource/);
  assert.match(resourcePage, /getRemindersForResource/);

  const sharesPage = readSource("src", "app", "(app)", "shares", "page.tsx");
  assert.match(sharesPage, /getAllResourceShares\(\)/);
  assert.match(sharesPage, /<SharedLinksManager initialShares=\{shares\} \/>/);
  assert.match(
    sharesPage,
    /Revoking a link disables public access immediately and never deletes the resource/,
  );

  const packageJson = JSON.parse(readSource("package.json"));
  assert.equal(packageJson.version, "0.11.0");
});

/* ----------------------------------------------------- security/performance */

test("security headers and public proxy rules protect share links and service worker", () => {
  const config = readSource("next.config.ts");
  for (const expected of [
    'key: "X-Content-Type-Options", value: "nosniff"',
    'key: "X-Frame-Options", value: "DENY"',
    'key: "Referrer-Policy", value: "strict-origin-when-cross-origin"',
    'key: "Referrer-Policy", value: "no-referrer"',
    'key: "Permissions-Policy"',
    "frame-ancestors 'none'",
    'source: "/sw.js"',
    'value: "no-cache, no-store, must-revalidate"',
    'key: "Service-Worker-Allowed", value: "/"',
    'source: "/share/:path*"',
    'value: "private, no-store, max-age=0"',
    'key: "X-Robots-Tag", value: "noindex, nofollow, noarchive"',
  ]) {
    assert.ok(config.includes(expected), `next.config.ts includes ${expected}`);
  }

  const proxy = readSource("src", "lib", "supabase", "proxy.ts");
  assert.match(proxy, /isSessionFreePath\(pathname\)/);
  assert.match(proxy, /isPublicPath\(pathname\)/);
  assert.ok(
    proxy.indexOf("isSessionFreePath(pathname)") < proxy.indexOf("isSupabaseConfigured()"),
    "public share/PWA paths bypass Supabase entirely",
  );
  assert.doesNotMatch(
    proxy,
    /function isPublicPath/,
    "route classification lives in public-routes",
  );

  for (const path of [
    "/login",
    "/signup",
    "/forgot-password",
    "/reset-password",
    "/auth/callback",
    "/share/abc",
    "/offline",
    "/manifest.webmanifest",
    "/sw.js",
  ]) {
    assert.equal(isPublicPath(path), true, `${path} is public`);
  }
  for (const path of ["/", "/resources", "/shares", "/settings", "/api/ask", "/api/export"]) {
    assert.equal(isPublicPath(path), false, `${path} requires a session`);
  }
  for (const path of ["/share/abc", "/offline", "/manifest.webmanifest", "/sw.js"]) {
    assert.equal(isSessionFreePath(path), true, `${path} skips session refresh`);
  }
  assert.equal(isSessionFreePath("/api/ask"), false);
});

test("overview stats use head-only counts without changing search, pagination or filters", () => {
  const queries = readSource("src", "features", "library", "queries.ts");
  const start = queries.indexOf("async function countResources");
  const end = queries.indexOf("/** Counts and preview lists for the overview page. */");
  assert.ok(start >= 0 && end > start);
  const countFn = queries.slice(start, end);
  assert.match(countFn, /select\("id", \{ count: "exact", head: true \}\)/);
  assert.match(countFn, /\.eq\("user_id", userId\)/);
  assert.match(countFn, /case "favorites":[\s\S]*is_favorite[\s\S]*neq\("status", "archived"\)/);
  assert.equal(countFn.includes("listResources"), false, "counts no longer load resources");

  assert.match(queries, /countResources\(supabase, userId, "all"\)/);
  assert.match(queries, /countResources\(supabase, userId, "archive"\)/);
  assert.match(queries, /Math\.min\(48, Math\.max\(1, Math\.floor\(limit\)\)\)/);
  assert.match(queries, /\.range\(safeOffset, safeOffset \+ safeLimit - 1\)/);
  assert.match(queries, /safeSearchTerm/);
  assert.match(
    queries,
    /title\.ilike\.\$\{pattern\},description\.ilike\.\$\{pattern\},original_url\.ilike\.\$\{pattern\}/,
  );
});
