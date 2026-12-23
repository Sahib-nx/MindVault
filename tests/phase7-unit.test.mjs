import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  escapeHtml,
  markdownPreview,
  renderMarkdownToHtml,
  safeLinkHref,
} from "../src/lib/markdown.ts";
import {
  RESOURCE_CSV_HEADERS,
  buildResourceCsv,
  escapeCsvCell,
  toCsv,
} from "../src/lib/export/csv.ts";
import { buildCsvRows, buildPersonalExportCsv } from "../src/lib/export/csv-rows.ts";
import {
  classifyReminder,
  formatReminderTime,
  isValidTimeZone,
  isoToZonedLocalInput,
  zonedLocalToIso,
} from "../src/lib/reminder-time.ts";
import {
  createHighlightInputSchema,
  updateHighlightInputSchema,
} from "../src/features/highlights/schemas.ts";
import {
  createNoteInputSchema,
  noteListInputSchema,
  updateNoteInputSchema,
} from "../src/features/notes/schemas.ts";
import { createReminderInputSchema } from "../src/features/reminders/schemas.ts";

const MIGRATION = readFileSync(
  new URL("../supabase/migrations/20261222014000_phase7_knowledge_workspace.sql", import.meta.url),
  "utf8",
);

const INITIAL_SCHEMA = readFileSync(
  new URL("../supabase/migrations/20261222001112_initial_schema.sql", import.meta.url),
  "utf8",
);

const EXPORT_ROUTE = readFileSync(
  new URL("../src/app/api/export/route.ts", import.meta.url),
  "utf8",
);

const RESOURCE_ID = "11111111-1111-4111-8111-111111111111";
const OTHER_ID = "22222222-2222-4222-8222-222222222222";

/* ------------------------------------------------------------------ notes */

test("note schemas bound the title, content and page size", () => {
  assert.equal(createNoteInputSchema.safeParse({}).success, true);
  assert.equal(createNoteInputSchema.safeParse({ resourceId: null }).success, true);
  assert.equal(createNoteInputSchema.safeParse({ title: "x".repeat(201) }).success, false);
  assert.equal(createNoteInputSchema.safeParse({ content: "a".repeat(100_001) }).success, false);
  assert.equal(createNoteInputSchema.safeParse({ resourceId: "not-a-uuid" }).success, false);

  assert.equal(
    updateNoteInputSchema.safeParse({ id: RESOURCE_ID, title: "Note", content: "Body" }).success,
    true,
  );
  assert.equal(
    updateNoteInputSchema.safeParse({ id: "abc", title: "n", content: "" }).success,
    false,
  );
});

test("note list input validates sort, paging and rejects a client-owned user id", () => {
  assert.equal(noteListInputSchema.safeParse({ sort: "updated" }).success, true);
  assert.equal(noteListInputSchema.safeParse({ sort: "relevance" }).success, false);
  assert.equal(noteListInputSchema.safeParse({ limit: 500 }).success, false);
  assert.equal(noteListInputSchema.safeParse({ offset: -1 }).success, false);

  const parsed = noteListInputSchema.parse({ q: "idea", userId: OTHER_ID });
  assert.equal("userId" in parsed, false, "user ids are never part of the input");
});

test("note update requires the loaded updated-at value for optimistic locking", () => {
  const schemaKeys = Object.keys(updateNoteInputSchema.shape);
  assert.ok(schemaKeys.includes("baseUpdatedAt"));
  assert.ok(schemaKeys.includes("id"));
});

/* ------------------------------------------------------------- highlights */

test("highlight schemas enforce text, annotation and colour", () => {
  assert.equal(
    createHighlightInputSchema.safeParse({ resourceId: RESOURCE_ID, text: "Keep this" }).success,
    true,
  );
  assert.equal(
    createHighlightInputSchema.safeParse({ resourceId: RESOURCE_ID, text: "   " }).success,
    false,
  );
  assert.equal(
    createHighlightInputSchema.safeParse({ resourceId: RESOURCE_ID, text: "a".repeat(5001) })
      .success,
    false,
  );
  assert.equal(
    createHighlightInputSchema.safeParse({ resourceId: RESOURCE_ID, text: "ok", color: "neon" })
      .success,
    false,
  );
  assert.equal(
    createHighlightInputSchema.safeParse({ resourceId: RESOURCE_ID, text: "ok", tags: ["a", "b"] })
      .success,
    true,
  );

  const updated = updateHighlightInputSchema.parse({
    id: RESOURCE_ID,
    text: "Changed",
    color: "sky",
  });
  assert.equal(updated.color, "sky");
  assert.deepEqual(updated.tags, []);
});

/* -------------------------------------------------------------- reminders */

test("reminder schema requires an absolute timestamp and a timezone", () => {
  const base = {
    resourceId: RESOURCE_ID,
    title: "Revisit",
    scheduledAt: "2026-12-24T08:30:00.000Z",
    timezone: "Europe/Berlin",
  };
  assert.equal(createReminderInputSchema.safeParse(base).success, true);
  assert.equal(
    createReminderInputSchema.safeParse({ ...base, scheduledAt: "24/12/2026 08:30" }).success,
    false,
  );
  assert.equal(createReminderInputSchema.safeParse({ ...base, title: "" }).success, false);
  assert.equal(createReminderInputSchema.safeParse({ ...base, timezone: "" }).success, false);
});

test("classifyReminder separates completed, overdue and upcoming", () => {
  const now = new Date("2026-12-22T12:00:00.000Z");
  assert.equal(classifyReminder("completed", "2026-12-01T10:00:00.000Z", now), "completed");
  assert.equal(classifyReminder("pending", "2026-12-22T11:59:00.000Z", now), "overdue");
  assert.equal(classifyReminder("pending", "2026-12-22T12:00:00.000Z", now), "upcoming");
  assert.equal(classifyReminder("pending", "2026-12-23T09:00:00.000Z", now), "upcoming");
  // A malformed stored value never becomes "overdue".
  assert.equal(classifyReminder("pending", "not-a-date", now), "upcoming");
});

test("zonedLocalToIso converts a wall clock in the reminder timezone", () => {
  assert.equal(zonedLocalToIso("2026-12-24T09:30", "UTC"), "2026-12-24T09:30:00.000Z");
  assert.equal(zonedLocalToIso("2026-12-24T09:30", "Europe/Berlin"), "2026-12-24T08:30:00.000Z");
  assert.equal(zonedLocalToIso("2026-07-01T09:30", "Europe/Berlin"), "2026-07-01T07:30:00.000Z");
  assert.equal(zonedLocalToIso("2026-12-24T09:30", "Asia/Kolkata"), "2026-12-24T04:00:00.000Z");
  assert.equal(zonedLocalToIso("2026-12-24T09:30", "Not/AZone"), "2026-12-24T09:30:00.000Z");
  assert.equal(zonedLocalToIso("", "UTC"), null);
  assert.equal(zonedLocalToIso("24-12-2026 09:30", "UTC"), null);
});

test("reminder time round-trips through the timezone input value", () => {
  const iso = zonedLocalToIso("2026-03-08T01:30", "America/New_York");
  assert.equal(iso, "2026-03-08T06:30:00.000Z");
  assert.equal(isoToZonedLocalInput(iso, "America/New_York"), "2026-03-08T01:30");
  assert.equal(isoToZonedLocalInput("nonsense", "UTC"), "");
});

test("timezone validation and formatting never throw", () => {
  assert.equal(isValidTimeZone("UTC"), true);
  assert.equal(isValidTimeZone("Europe/Berlin"), true);
  assert.equal(isValidTimeZone("Mars/Olympus"), false);
  assert.equal(isValidTimeZone(""), false);
  assert.match(formatReminderTime("2026-12-24T08:30:00.000Z", "Europe/Berlin"), /2026/);
  assert.equal(formatReminderTime("nonsense", "UTC"), "Unknown time");
});

/* --------------------------------------------------------------- markdown */

test("markdown escapes raw HTML before applying formatting", () => {
  const html = renderMarkdownToHtml('<script>alert("x")</script>');
  assert.equal(html.includes("<script>"), false);
  assert.ok(html.includes("&lt;script&gt;"));
  assert.equal(escapeHtml(`<img src=x onerror="alert(1)">`).includes("<img"), false);
});

test("markdown renders the supported block and inline formats", () => {
  const html = renderMarkdownToHtml(
    "# Title\n\nSome **bold** and _italic_ and `code`.\n\n- first\n- second\n\n1. one\n2. two\n\n> quoted",
  );
  assert.ok(html.includes("<h1>Title</h1>"));
  assert.ok(html.includes("<strong>bold</strong>"));
  assert.ok(html.includes("<em>italic</em>"));
  assert.ok(html.includes("<code>code</code>"));
  assert.ok(html.includes("<ul><li>first</li><li>second</li></ul>"));
  assert.ok(html.includes("<ol><li>one</li><li>two</li></ol>"));
  assert.ok(html.includes("<blockquote>quoted</blockquote>"));
});

test("markdown links allow http(s) only and escape the attribute", () => {
  const good = renderMarkdownToHtml("[site](https://example.com/a?b=1&c=2)");
  assert.ok(good.includes('href="https://example.com/a?b=1&amp;c=2"'));
  assert.ok(good.includes('rel="noreferrer noopener"'));
  assert.ok(good.includes('target="_blank"'));

  for (const bad of [
    "javascript:alert(1)",
    "data:text/html;base64,abc",
    "vbscript:msgbox(1)",
    "//example.com",
  ]) {
    const html = renderMarkdownToHtml(`[click](${bad})`);
    assert.equal(html.includes("href="), false, `blocked ${bad}`);
  }
  assert.equal(safeLinkHref("javascript:alert(1)"), null);
  assert.equal(safeLinkHref("/relative"), null);
  assert.match(safeLinkHref("https://example.com"), /^https:\/\/example\.com/);
});

test("markdown preview strips formatting markup and truncates", () => {
  assert.equal(markdownPreview("**bold** _text_"), "bold text");
  assert.equal(markdownPreview(""), "");
  assert.equal(markdownPreview("# Heading\n\nBody", 40), "Heading Body");
  const clipped = markdownPreview("word ".repeat(60), 20);
  assert.ok(clipped.length <= 20);
  assert.ok(clipped.endsWith("…"));
});

test("markdown handles empty and non-string input safely", () => {
  assert.equal(renderMarkdownToHtml(""), "");
  assert.equal(renderMarkdownToHtml("   "), "");
  assert.equal(renderMarkdownToHtml(undefined), "");
});

/* ------------------------------------------------------------------- CSV */

test("CSV cells are quoted when needed", () => {
  assert.equal(escapeCsvCell("plain"), "plain");
  assert.equal(escapeCsvCell("has,comma"), '"has,comma"');
  assert.equal(escapeCsvCell('say "hi"'), '"say ""hi"""');
  assert.equal(escapeCsvCell("line\nbreak"), '"line\nbreak"');
  assert.equal(escapeCsvCell(null), "");
  assert.equal(escapeCsvCell(undefined), "");
  assert.equal(escapeCsvCell(3), "3");
});

test("CSV cells are protected against spreadsheet formula injection", () => {
  for (const value of ["=1+1", "+SUM(A1)", "-2+3", "@cmd", "\tTab", "\rCarriage"]) {
    const guarded = escapeCsvCell(value).replace(/^"/, "");
    assert.equal(guarded.startsWith("'"), true, `guarded ${JSON.stringify(value)}`);
  }
  assert.equal(escapeCsvCell("=1+1"), "'=1+1");
  assert.equal(escapeCsvCell('=HYPERLINK("http://x")'), `"'=HYPERLINK(""http://x"")"`);
  // Plain text that merely contains those characters is untouched.
  assert.equal(escapeCsvCell("a = b"), "a = b");
});

test("toCsv writes a header-safe row per line with CRLF endings", () => {
  const csv = toCsv([
    ["a", "b"],
    ["1", "=bad"],
  ]);
  assert.equal(csv, "a,b\r\n1,'=bad\r\n");
});

test("resource CSV has the documented columns and rows", () => {
  const csv = buildResourceCsv([
    {
      title: 'A "quoted" title',
      url: "https://example.com",
      description: "Desc",
      type: "article",
      platform: "web",
      status: "unread",
      favorite: true,
      tags: ["alpha", "beta"],
      collections: ["Reading"],
      savedAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-02T00:00:00.000Z",
    },
  ]);
  const [header, row] = csv.split("\r\n");
  assert.equal(header, RESOURCE_CSV_HEADERS.join(","));
  assert.ok(row.includes('"A ""quoted"" title"'));
  assert.ok(row.includes("alpha, beta"));
  assert.ok(row.includes("Reading"));
  assert.ok(row.includes(",yes,"));
});

test("personal export rows join tag and collection names per resource", () => {
  const rows = buildCsvRows({
    resources: [
      {
        id: RESOURCE_ID,
        original_url: "https://example.com/a",
        title: "Resource A",
        description: null,
        platform: null,
        resource_type: "article",
        status: "unread",
        is_favorite: false,
        saved_at: "2026-01-01T00:00:00.000Z",
        updated_at: "2026-01-02T00:00:00.000Z",
      },
      {
        id: OTHER_ID,
        original_url: "https://example.com/b",
        title: null,
        description: "B",
        platform: "web",
        resource_type: "video",
        status: "learning",
        is_favorite: true,
        saved_at: "2026-01-03T00:00:00.000Z",
        updated_at: "2026-01-04T00:00:00.000Z",
      },
    ],
    collections: [{ id: RESOURCE_ID, name: "Reading" }],
    tags: [{ id: OTHER_ID, name: "security" }],
    resourceCollections: [{ resource_id: RESOURCE_ID, collection_id: RESOURCE_ID }],
    resourceTags: [{ resource_id: RESOURCE_ID, tag_id: OTHER_ID }],
  });

  assert.equal(rows.length, 2);
  assert.deepEqual(rows[0].tags, ["security"]);
  assert.deepEqual(rows[0].collections, ["Reading"]);
  assert.deepEqual(rows[1].tags, []);
  // A resource without a title falls back to its URL, never an empty cell.
  assert.equal(rows[1].title, "https://example.com/b");
  assert.equal(rows[1].favorite, true);
});

test("personal export CSV includes the header once and every resource", () => {
  const csv = buildPersonalExportCsv({
    resources: [
      {
        id: RESOURCE_ID,
        original_url: "=cmd|' /C calc'!A0",
        title: "=cmd",
        description: "",
        platform: "",
        resource_type: "article",
        status: "unread",
        is_favorite: false,
        saved_at: "2026-01-01T00:00:00.000Z",
        updated_at: "2026-01-02T00:00:00.000Z",
      },
    ],
    collections: [],
    tags: [],
    resourceCollections: [],
    resourceTags: [],
  });
  const lines = csv.split("\r\n").filter(Boolean);
  assert.equal(lines.length, 2);
  assert.ok(lines[1].startsWith("'=cmd"));
  assert.ok(lines[1].includes("'=cmd|"));
});

/* -------------------------------------------------- export route security */

test("export route never touches credential or secret material", () => {
  for (const forbidden of [
    "user_ai_credentials",
    "encrypted",
    "SUPABASE_SECRET_KEY",
    "service_role",
    "api_key",
    "access_token",
  ]) {
    assert.equal(
      EXPORT_ROUTE.toLowerCase().includes(forbidden.toLowerCase()),
      false,
      `export route mentions ${forbidden}`,
    );
  }
  assert.ok(EXPORT_ROUTE.includes("getClaims"));
  assert.ok(EXPORT_ROUTE.includes("no-store"));
});

/* --------------------------------------------------------- SQL invariants */

test("every Phase 7 table has RLS enabled and no anonymous grant", () => {
  const tables = ["notes", "highlights", "highlight_tags", "resource_reminders", "resource_views"];
  for (const table of tables) {
    assert.ok(
      MIGRATION.includes(`alter table public.${table} enable row level security;`),
      `RLS on ${table}`,
    );
    assert.ok(
      MIGRATION.includes(
        `revoke all on table public.${table} from public, anon, authenticated, service_role;`,
      ),
      `revoke on ${table}`,
    );
  }
  assert.equal(/grant [a-z, ]+ on table public\.\w+ to anon/.test(MIGRATION), false);
});

test("ownership policies compare user_id with auth.uid() for every table", () => {
  const actionsByTable = {
    notes: ["select", "insert", "update", "delete"],
    highlights: ["select", "insert", "update", "delete"],
    highlight_tags: ["select", "insert", "delete"],
    resource_reminders: ["select", "insert", "update", "delete"],
  };
  for (const [table, actions] of Object.entries(actionsByTable)) {
    for (const action of actions) {
      assert.ok(
        MIGRATION.includes(`on public.${table}\n  for ${action} to authenticated`),
        `${table} ${action} policy`,
      );
    }
  }
  assert.equal((MIGRATION.match(/auth\.uid\(\)/g) ?? []).length > 20, true);
});

test("resource_views is read-only to clients and written by the helper", () => {
  assert.ok(MIGRATION.includes("grant select on table public.resource_views to authenticated"));
  assert.equal(MIGRATION.includes("insert on table public.resource_views"), false);
  assert.ok(MIGRATION.includes("security definer"));
  assert.ok(MIGRATION.includes("set search_path = ''"));
  // Throttled to one write per 30 minutes per user and resource.
  assert.ok(MIGRATION.includes("interval '30 minutes'"));
  // The helper verifies ownership before writing.
  assert.ok(MIGRATION.includes("r.user_id = v_user_id"));
});

test("rediscovery excludes archived rows and is deterministic per day", () => {
  assert.ok(MIGRATION.includes("r.status <> 'archived'"));
  assert.ok(MIGRATION.includes("interval '14 days'"));
  assert.ok(MIGRATION.includes("to_char(now() at time zone 'utc', 'YYYY-MM-DD')"));
  assert.ok(MIGRATION.includes("md5(c.id::text ||"));
  assert.ok(MIGRATION.includes("limit least(greatest(coalesce(p_limit, 12), 1), 24)"));
});

test("recommendations are owner-scoped, never self-referencing, provider-filtered", () => {
  assert.ok(MIGRATION.includes("and e.resource_id <> p_resource_id"));
  assert.ok(MIGRATION.includes("and r.id <> p_resource_id"));
  assert.ok(MIGRATION.includes("e.provider = p_provider"));
  assert.ok(MIGRATION.includes("e.model = p_model"));
  assert.ok(MIGRATION.includes("e.embedding_version = p_embedding_version"));
  assert.ok(MIGRATION.includes("e.status = 'ready'"));
  assert.ok(MIGRATION.includes("p_provider in ('google_gemini', 'nvidia_nemotron')"));
  assert.ok(MIGRATION.includes("and e.user_id = v_user_id"));
  assert.ok(MIGRATION.includes("and r.user_id = v_user_id"));
  assert.ok(MIGRATION.includes("not (r.id = any (v_seen))"));
  // The RPCs are not executable by anonymous users.
  assert.equal(/grant execute on function public\.\w+\([^)]*\) to anon/.test(MIGRATION), false);
});

test("notes survive resource deletion through a set-null foreign key", () => {
  assert.ok(MIGRATION.includes("references public.resources (id) on delete set null"));
  assert.ok(MIGRATION.includes("private.notes_validate_links"));
});

/* ------------------------------------------- composite foreign-key integrity */

function normalize(text) {
  return text.toLowerCase().replace(/\s+/g, " ");
}

// Every `create table ... ( ... )` block with its table name and body.
function tableBlocks(sql) {
  const blocks = [];
  for (const match of sql.matchAll(/create table (?:if not exists )?public\.(\w+) \(/g)) {
    const table = match[1];
    const start = match.index + match[0].length;
    let depth = 1;
    let end = start;
    while (end < sql.length && depth > 0) {
      if (sql[end] === "(") depth += 1;
      else if (sql[end] === ")") depth -= 1;
      end += 1;
    }
    blocks.push({ table, body: sql.slice(start, end - 1) });
  }
  return blocks;
}

// Collects the column sets that PostgreSQL accepts as foreign-key targets
// (primary keys, unique constraints and plain-column unique indexes) for each
// table created in a migration file.
function collectUniqueKeys(sql) {
  const keys = new Map();
  const add = (table, columns) => {
    const set = keys.get(table) ?? new Set();
    set.add(columns.map((c) => c.trim()).join(","));
    keys.set(table, set);
  };

  for (const { table, body } of tableBlocks(sql)) {
    for (const pk of body.matchAll(/\b(\w+) uuid primary key\b/g)) {
      add(table, [pk[1]]);
    }
    for (const pk of body.matchAll(/primary key \(([^)]+)\)/g)) {
      add(table, pk[1].split(","));
    }
    for (const uq of body.matchAll(/unique \(([^)]+)\)/g)) {
      add(table, uq[1].split(","));
    }
  }

  for (const match of sql.matchAll(
    /create unique index (?:if not exists )?\w+\s+on public\.(\w+) \(([^)]+)\)/g,
  )) {
    if (match[2].includes("(")) continue; // expression index: not a valid FK target
    add(match[1], match[2].split(","));
  }

  return keys;
}

function compositeForeignKeys(sql) {
  const fks = [];
  for (const { table, body } of tableBlocks(sql)) {
    for (const match of body.matchAll(
      /foreign key \(([^)]+)\)\s*references public\.(\w+) \(([^)]+)\)/g,
    )) {
      const columns = match[1].split(",").map((c) => c.trim());
      const refColumns = match[3].split(",").map((c) => c.trim());
      if (columns.length > 1) {
        fks.push({ columns, table, refTable: match[2], refColumns });
      }
    }
  }
  return fks;
}

test("highlights has a unique index on (id, user_id) before highlight_tags is created", () => {
  const normalized = normalize(MIGRATION);
  const index =
    "create unique index if not exists highlights_id_user_id_uidx on public.highlights (id, user_id);";
  const indexAt = normalized.indexOf(index);
  const tagsAt = normalized.indexOf("create table if not exists public.highlight_tags");

  assert.notEqual(indexAt, -1, "the unique index statement must exist");
  assert.notEqual(tagsAt, -1, "highlight_tags must be created");
  assert.ok(indexAt < tagsAt, "the unique index must exist before highlight_tags");
  // The primary key on highlights.id is preserved.
  assert.ok(
    normalized.includes("create table if not exists public.highlights ( id uuid primary key"),
  );
  assert.equal(normalized.includes("drop index"), false);
});

test("the composite foreign key from highlight_tags to highlights stays intact", () => {
  const normalized = normalize(MIGRATION);
  assert.ok(
    normalized.includes(
      "constraint highlight_tags_highlight_fkey foreign key (highlight_id, user_id) references public.highlights (id, user_id) on delete cascade",
    ),
    "highlight_tags keeps its same-user composite foreign key to highlights",
  );
  assert.ok(
    normalized.includes(
      "constraint highlight_tags_tag_fkey foreign key (tag_id, user_id) references public.tags (id, user_id) on delete cascade",
    ),
  );
});

test("every composite foreign key in Phase 7 has a valid referenced uniqueness key", () => {
  const keys = collectUniqueKeys(INITIAL_SCHEMA + "\n" + MIGRATION);
  const fks = compositeForeignKeys(MIGRATION);

  // Guard the audit itself: all five expected composite FKs are found.
  assert.deepEqual(fks.map((fk) => `${fk.table}(${fk.columns.join(",")})`).sort(), [
    "highlight_tags(highlight_id,user_id)",
    "highlight_tags(tag_id,user_id)",
    "highlights(resource_id,user_id)",
    "resource_reminders(resource_id,user_id)",
    "resource_views(resource_id,user_id)",
  ]);

  for (const fk of fks) {
    const referenced = fk.refColumns.join(",");
    assert.ok(
      keys.get(fk.refTable)?.has(referenced),
      `${fk.table} (${fk.columns.join(",")}) references ${fk.refTable} (${referenced}) without matching uniqueness`,
    );
  }
});

test("referenced owner keys exist in the Phase 2 schema", () => {
  const keys = collectUniqueKeys(INITIAL_SCHEMA);
  assert.ok(keys.get("resources")?.has("id,user_id"));
  assert.ok(keys.get("tags")?.has("id,user_id"));
  assert.ok(keys.get("collections")?.has("id,user_id"));
});

test("Phase 7 reruns are safe after a partial failure and never destroy data", () => {
  const normalized = normalize(MIGRATION);
  // No destructive statements anywhere.
  assert.equal(/\bdrop table\b/.test(normalized), false);
  assert.equal(/\bdrop index\b/.test(normalized), false);
  assert.equal(/\bdrop constraint\b/.test(normalized), false);
  assert.equal(/\btruncate\b/.test(normalized), false);
  assert.equal(/\bdelete from\b/.test(normalized), false);
  // Every table and index creation is guarded.
  assert.equal(/create table (?!if not exists)/.test(normalized), false);
  assert.equal(/create (?:unique )?index (?!if not exists)/.test(normalized), false);
  // Functions are replaced, not recreated.
  assert.equal(/create function\b/.test(normalized), false);
  // Every policy and trigger is dropped before it is created.
  for (const match of MIGRATION.matchAll(/create policy (\w+)/g)) {
    assert.ok(
      normalized.includes(`drop policy if exists ${match[1].toLowerCase()}`),
      `policy ${match[1]} is dropped before creation`,
    );
  }
  for (const match of MIGRATION.matchAll(/create trigger (\w+)/g)) {
    assert.ok(
      normalized.includes(`drop trigger if exists ${match[1].toLowerCase()}`),
      `trigger ${match[1]} is dropped before creation`,
    );
  }
});
