import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const MIGRATIONS_ROOT = join(REPO_ROOT, "supabase", "migrations");
const CORRECTIVE_MIGRATION = "20261222016000_corrective_hardening.sql";
const PHASE6_MIGRATION = "20261222013000_phase6_ask_rag.sql";
const PHASE5_MIGRATION = "20261222012000_phase5_search_embeddings.sql";
const INITIAL_SCHEMA_MIGRATION = "20261222001112_initial_schema.sql";

function readMigration(filename) {
  return readFileSync(join(MIGRATIONS_ROOT, filename), "utf8");
}

function normalize(sql) {
  return sql
    .replace(/--[\s\S]*?$/gm, "")
    .replace(/\s+/g, " ")
    .trim();
}

const correctiveSql = readMigration(CORRECTIVE_MIGRATION);
const phase6Sql = readMigration(PHASE6_MIGRATION);
const phase5Sql = readMigration(PHASE5_MIGRATION);
const initialSchemaSql = readMigration(INITIAL_SCHEMA_MIGRATION);

// ---------------------------------------------------------------------------
// Fix A — content-hash consistency in enqueue_my_embedding_jobs
// ---------------------------------------------------------------------------

test("enqueue_my_embedding_jobs skips ready embedding only when content_hash matches", () => {
  const sql = normalize(correctiveSql);

  // The NOT EXISTS subquery now also compares content_hash against the
  // current resource content, computed via the private helpers.
  assert.match(
    sql,
    /e\.content_hash\s*=\s*private\.resource_embedding_hash\s*\(\s*private\.resource_embedding_content\s*\(r\.id\)\s*\)/,
    "content_hash comparison must be present in the NOT EXISTS subquery",
  );

  // The replacement still calls queue_embedding_for_resource for eligible
  // resources (unchanged content is skipped by the private function itself).
  assert.ok(
    sql.includes("perform private.queue_embedding_for_resource("),
    "queue_embedding_for_resource must still be called for eligible resources",
  );

  // Active-provider selection and provider/model/version isolation preserved.
  assert.ok(
    sql.includes("where r.user_id = v_user_id"),
    "resources are still filtered by caller ownership",
  );
  assert.ok(sql.includes("and e.provider = p_provider"), "provider isolation is preserved");
  assert.ok(sql.includes("and e.model = p_model"), "model isolation is preserved");
  assert.ok(
    sql.includes("and e.embedding_version = p_embedding_version"),
    "embedding_version isolation is preserved",
  );

  // The function remains SECURITY DEFINER with empty search_path.
  assert.ok(sql.includes("security definer"), "function remains security definer");
  assert.ok(sql.includes("set search_path = ''"), "search_path remains empty");
});

test("enqueue_my_embedding_jobs still rejects unsupported provider/model pairs", () => {
  const sql = normalize(correctiveSql);

  assert.ok(
    sql.includes("private.is_supported_embedding_space("),
    "supported-space validation is preserved",
  );
  assert.ok(
    sql.includes("raise exception 'Unsupported embedding configuration'"),
    "unsupported configurations still raise",
  );
});

// ---------------------------------------------------------------------------
// Fix B — AI conversation ownership integrity
// ---------------------------------------------------------------------------

test("ai_conversations has a unique key on (id, user_id)", () => {
  const sql = normalize(correctiveSql);

  assert.ok(
    sql.includes("constraint ai_conversations_id_user_id_key unique (id, user_id)"),
    "unique key on (id, user_id) must exist",
  );

  // Primary key on id is preserved.
  assert.ok(
    phase6Sql.includes("id uuid primary key default gen_random_uuid()"),
    "primary key on ai_conversations.id is preserved in Phase 6",
  );
});

test("ai_messages has a composite foreign key to ai_conversations(id, user_id)", () => {
  const sql = normalize(correctiveSql);

  assert.ok(
    sql.includes(
      "constraint ai_messages_conversation_owner_fkey foreign key (conversation_id, user_id) references public.ai_conversations (id, user_id) on delete cascade",
    ),
    "composite FK with ON DELETE CASCADE must exist",
  );
});

test("ai_messages composite FK validation runs before constraint creation", () => {
  const sql = correctiveSql;

  // The DO block that validates existing data must appear before the FK.
  const fkIndex = sql.indexOf("ai_messages_conversation_owner_fkey");
  const doBlockIndex = sql.indexOf("Cannot add composite ownership foreign key");
  assert.ok(doBlockIndex > -1, "data-validation DO block must exist");
  assert.ok(fkIndex > -1, "composite FK must be created");
  assert.ok(doBlockIndex < fkIndex, "validation must precede constraint");
});

// ---------------------------------------------------------------------------
// Fix C — Provider/model pairing validation
// ---------------------------------------------------------------------------

test("ai_conversations has provider/model pairing constraint", () => {
  const sql = normalize(correctiveSql);

  assert.ok(
    sql.includes("constraint ai_conversations_provider_model_pair_check"),
    "pairing constraint on ai_conversations must exist",
  );

  // Both verified pairs must be accepted.
  assert.ok(
    sql.includes("(provider = 'google_gemini' and model = 'gemini-3.5-flash-lite')"),
    "google_gemini / gemini-3.5-flash-lite must be an accepted pair",
  );
  assert.ok(
    sql.includes(
      "(provider = 'nvidia_nemotron' and model = 'nvidia/nemotron-3.5-lightning-30b-a3b')",
    ),
    "nvidia_nemotron / nvidia/nemotron-3.5-lightning-30b-a3b must be an accepted pair",
  );

  // Null provider or null model remains allowed (defensive, matches app).
  assert.ok(
    sql.includes("provider is null or model is null"),
    "null provider or model remains allowed",
  );
});

test("ai_messages has provider/model pairing constraint", () => {
  const sql = normalize(correctiveSql);

  assert.ok(
    sql.includes("constraint ai_messages_provider_model_pair_check"),
    "pairing constraint on ai_messages must exist",
  );

  assert.ok(
    sql.includes("(provider = 'google_gemini' and model = 'gemini-3.5-flash-lite')"),
    "google_gemini / gemini-3.5-flash-lite must be an accepted pair",
  );
  assert.ok(
    sql.includes(
      "(provider = 'nvidia_nemotron' and model = 'nvidia/nemotron-3.5-lightning-30b-a3b')",
    ),
    "nvidia_nemotron / nvidia/nemotron-3.5-lightning-30b-a3b must be an accepted pair",
  );
});

test("pairing constraints validate existing data before creation", () => {
  const sql = correctiveSql;

  const convDoIndex = sql.indexOf(
    "Cannot add provider/model pairing constraint: % conversation(s)",
  );
  const msgDoIndex = sql.indexOf("Cannot add provider/model pairing constraint: % message(s)");
  const convConstraintIndex = sql.indexOf("ai_conversations_provider_model_pair_check");
  const msgConstraintIndex = sql.indexOf("ai_messages_provider_model_pair_check");

  assert.ok(convDoIndex > -1, "ai_conversations data validation must exist");
  assert.ok(msgDoIndex > -1, "ai_messages data validation must exist");
  assert.ok(
    convDoIndex < convConstraintIndex,
    "ai_conversations validation must precede constraint",
  );
  assert.ok(msgDoIndex < msgConstraintIndex, "ai_messages validation must precede constraint");
});

test("pairing constraints do not confuse answer models with embedding models", () => {
  const sql = correctiveSql;

  // The accepted models are answer-generation models from the AI registry,
  // not embedding models (gemini-embedding-001, nvidia/nemotron-3.5-embed-1b).
  assert.ok(sql.includes("gemini-3.5-flash-lite"), "Gemini answer model must be referenced");
  assert.ok(
    sql.includes("nvidia/nemotron-3.5-lightning-30b-a3b"),
    "NVIDIA answer model must be referenced",
  );
  assert.ok(
    !sql.includes("gemini-embedding-001"),
    "embedding model must not appear in pairing constraints",
  );
  assert.ok(
    !sql.includes("nvidia/nemotron-3.5-embed-1b"),
    "embedding model must not appear in pairing constraints",
  );
});

// ---------------------------------------------------------------------------
// Fix D — Private helper privilege hardening
// ---------------------------------------------------------------------------

test("private.is_attempts_limit_constraint is explicitly revoked from all roles", () => {
  const sql = normalize(correctiveSql);

  assert.ok(
    sql.includes(
      "revoke all on function private.is_attempts_limit_constraint(text) from public, anon, authenticated, service_role",
    ),
    "explicit revocation on is_attempts_limit_constraint must exist",
  );
});

test("private-schema protections are preserved", () => {
  // The schema-level revocation from Phase 2 (initial schema) remains in place
  // and protects all private-schema functions, including
  // is_attempts_limit_constraint.
  assert.ok(
    initialSchemaSql.includes("revoke all on schema private from public"),
    "schema-level private revocation from Phase 2 must still exist",
  );
});

// ---------------------------------------------------------------------------
// Fix E — pgvector operator resolution in recommend_related_resources
// ---------------------------------------------------------------------------

test("recommend_related_resources uses schema-qualified pgvector operator", () => {
  const sql = normalize(correctiveSql);

  assert.ok(
    sql.includes("e.embedding operator(extensions.<=>) v_source_embedding"),
    "cosine-distance operator must be schema-qualified with extensions.<=>",
  );

  // The function remains SECURITY DEFINER with empty search_path.
  assert.ok(sql.includes("security definer"), "function remains security definer");
  assert.ok(sql.includes("set search_path = ''"), "search_path remains empty");
});

test("Phase 5 search RPCs already use the schema-qualified operator pattern", () => {
  // Confirms the existing pattern that Fix E aligns with.
  assert.ok(
    phase5Sql.includes("operator(extensions.<=>)"),
    "Phase 5 search functions use extensions.<=> for consistency",
  );
});

// ---------------------------------------------------------------------------
// Existing protections preserved
// ---------------------------------------------------------------------------

test("RLS and grants on ai_conversations and ai_messages remain intact", () => {
  // The corrective migration does not alter RLS or grants.
  assert.ok(
    phase6Sql.includes("alter table public.ai_conversations enable row level security"),
    "RLS on ai_conversations must remain enabled",
  );
  assert.ok(
    phase6Sql.includes("alter table public.ai_messages enable row level security"),
    "RLS on ai_messages must remain enabled",
  );
  assert.ok(
    phase6Sql.includes(
      "grant select, insert, update, delete on table public.ai_conversations to authenticated",
    ),
    "ai_conversations grants to authenticated must remain",
  );
  assert.ok(
    phase6Sql.includes("grant select, insert, delete on table public.ai_messages to authenticated"),
    "ai_messages grants to authenticated must remain",
  );
});

test("corrective migration does not drop or alter any Phase 1-5 tables", () => {
  const sql = normalize(correctiveSql);

  assert.ok(!sql.includes("drop table"), "no tables are dropped");
  assert.ok(!sql.includes("delete from"), "no rows are deleted");
  assert.ok(!sql.includes("drop index"), "no indexes are dropped");
  assert.ok(!sql.includes("drop trigger"), "no triggers are dropped");
});
