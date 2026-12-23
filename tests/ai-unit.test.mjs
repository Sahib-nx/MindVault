// MindVault Phase 4 — AI provider unit tests
// ---------------------------------------------------------------------------
// Run with: npm test (node --import tsx --test tests/)
//
// These tests need no network, database or real provider keys. Provider SDK
// and HTTP calls are mocked, and the credential vault uses an in-memory fake.

import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  AES_GCM_IV_BYTES,
  AES_GCM_TAG_BYTES,
  credentialAad,
  decryptCredential,
  encryptCredential,
  isEncryptionKeyConfigured,
  parseEncryptionKey,
} from "../src/lib/ai/encryption.ts";
import {
  AI_PROVIDERS,
  getDefaultModel,
  getProviderDefinition,
  getSelectableModels,
  isAIProviderId,
  isModelSelectable,
  isModelSupported,
  resolveModelSelection,
} from "../src/lib/ai/registry.ts";
import {
  AIError,
  classifyProviderError,
  mapProviderHttpStatusToAIErrorCode,
  toAIErrorInfo,
  toProviderValidationStatus,
} from "../src/lib/ai/errors.ts";
import {
  providerActionInputSchema,
  saveAiCredentialInputSchema,
  setActiveProviderInputSchema,
  setPreferredModelInputSchema,
  testAiCredentialInputSchema,
} from "../src/lib/ai/schemas.ts";
import {
  GEMINI_CONNECTION_TEST_MAX_TOKENS,
  GEMINI_CONNECTION_TEST_PROMPT,
  createGeminiAdapter,
} from "../src/lib/ai/providers/gemini.ts";
import {
  NVIDIA_CHAT_COMPLETIONS_ENDPOINT,
  NVIDIA_CONNECTION_TEST_MAX_TOKENS,
  NVIDIA_CONNECTION_TEST_PROMPT,
  createNvidiaAdapter,
} from "../src/lib/ai/providers/nvidia.ts";
import {
  isMissingStorageError,
  listCredentialMetadata,
  loadDecryptedCredential,
  recordCredentialTestResult,
  removeCredential,
  saveCredential,
} from "../src/lib/ai/credential-vault.ts";
import { generateProviderText, testProviderConnection } from "../src/lib/ai/ai-service-core.ts";
import { resetRateLimiter } from "../src/lib/ai/rate-limit.ts";
import {
  buildAISettingsSummary,
  resolvePreferredModelForProvider,
} from "../src/lib/ai/settings-summary.ts";
import { AI_PROVIDER_IDS, PROVIDER_VALIDATION_STATUSES } from "../src/lib/ai/types.ts";
import {
  ADMIN_CLIENT_OPTIONS,
  createIsolatedAdminClient,
} from "../src/lib/supabase/admin-client.ts";
import { getSupabaseAdminConfig } from "../src/lib/supabase/config.ts";

const GEMINI_MODEL = "gemini-3.5-flash-lite";
const NVIDIA_MODEL = "nvidia/nemotron-3.5-lightning-30b-a3b";
const TEST_USER = "11111111-1111-4111-8111-111111111111";
const OTHER_USER = "22222222-2222-4222-8222-222222222222";
const TEST_KEY = "test-key-not-a-real-credential";
const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SRC_ROOT = join(REPO_ROOT, "src");
const MIGRATIONS_ROOT = join(REPO_ROOT, "supabase", "migrations");

function newTestKey() {
  return randomBytes(32);
}

function listFilesRecursive(directory) {
  const files = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const fullPath = join(directory, entry.name);
    if (entry.isDirectory()) files.push(...listFilesRecursive(fullPath));
    else if (entry.isFile()) files.push(fullPath);
  }
  return files;
}

// ---------------------------------------------------------------------------
// Fake credential vault
// ---------------------------------------------------------------------------

function createFakeVault({ missingTable = false } = {}) {
  const rows = [];
  const calls = [];

  function makeQuery(table) {
    const state = {
      table,
      op: "select",
      columns: "*",
      filters: [],
      values: null,
      options: null,
      single: false,
      maybeSingle: false,
    };

    async function execute() {
      calls.push({
        table,
        op: state.op,
        columns: state.columns,
        filters: [...state.filters],
        values: state.values ? { ...state.values } : null,
        options: state.options,
      });
      if (missingTable) {
        return {
          data: null,
          error: {
            code: "42P01",
            message: 'relation "user_ai_credentials" does not exist',
          },
        };
      }

      const matches = rows.filter((row) =>
        state.filters.every(([column, value]) => row[column] === value),
      );

      if (state.op === "select") {
        if (state.single || state.maybeSingle) {
          if (matches.length === 0) {
            return {
              data: null,
              error: state.single
                ? {
                    code: "PGRST116",
                    message: "JSON object requested, multiple (or no) rows returned",
                  }
                : null,
            };
          }
          return { data: { ...matches[0] }, error: null };
        }
        return { data: matches.map((row) => ({ ...row })), error: null };
      }

      if (state.op === "upsert") {
        const conflictColumns = (state.options?.onConflict ?? "id")
          .split(",")
          .map((value) => value.trim());
        const index = rows.findIndex((row) =>
          conflictColumns.every((column) => row[column] === state.values[column]),
        );
        if (index >= 0) {
          rows[index] = {
            ...rows[index],
            ...state.values,
            updated_at: "2026-12-22T01:00:00.000Z",
          };
        } else {
          rows.push({
            id: `row-${rows.length + 1}`,
            created_at: "2026-12-22T00:00:00.000Z",
            updated_at: "2026-12-22T00:00:00.000Z",
            ...state.values,
          });
        }
        const stored = rows.find((row) =>
          conflictColumns.every((column) => row[column] === state.values[column]),
        );
        return { data: stored ? { ...stored } : null, error: null };
      }

      if (state.op === "update") {
        let updated = null;
        for (let index = 0; index < rows.length; index += 1) {
          if (state.filters.every(([column, value]) => rows[index][column] === value)) {
            rows[index] = { ...rows[index], ...state.values };
            updated = rows[index];
          }
        }
        return { data: updated ? { ...updated } : null, error: null };
      }

      if (state.op === "delete") {
        let removed = null;
        for (let index = rows.length - 1; index >= 0; index -= 1) {
          if (state.filters.every(([column, value]) => rows[index][column] === value)) {
            removed = rows[index];
            rows.splice(index, 1);
          }
        }
        return { data: removed ? { id: removed.id } : null, error: null };
      }

      return { data: null, error: null };
    }

    const builder = {
      select(columns = "*") {
        state.columns = columns;
        return builder;
      },
      eq(column, value) {
        state.filters.push([column, value]);
        return builder;
      },
      upsert(values, options) {
        state.op = "upsert";
        state.values = values;
        state.options = options;
        return builder;
      },
      update(values) {
        state.op = "update";
        state.values = values;
        return builder;
      },
      delete() {
        state.op = "delete";
        return builder;
      },
      maybeSingle() {
        state.maybeSingle = true;
        return builder;
      },
      single() {
        state.single = true;
        return builder;
      },
      then(onFulfilled, onRejected) {
        return execute().then(onFulfilled, onRejected);
      },
    };

    return builder;
  }

  return {
    client: { from: (table) => makeQuery(table) },
    rows,
    calls,
  };
}

// ---------------------------------------------------------------------------
// Fake AI service dependencies
// ---------------------------------------------------------------------------

function createFakeAdapter(providerId, options = {}) {
  const calls = { test: [], generate: [], validate: [] };
  const adapter = {
    providerId,
    displayName: providerId,
    validateModel(modelId) {
      calls.validate.push(modelId);
      if (options.validateError) throw options.validateError;
      if (!isModelSupported(providerId, modelId)) {
        throw new AIError("unsupported_model", { providerId });
      }
      return modelId;
    },
    async testConnection(input) {
      calls.test.push({ ...input });
      if (options.testError) throw options.testError;
      return { providerId, modelId: input.modelId };
    },
    async generateText(input) {
      calls.generate.push({ ...input });
      if (options.generateError) throw options.generateError;
      return { providerId, modelId: input.request.modelId, text: "generated text" };
    },
  };
  return { adapter, calls };
}

function createFakeResolver(options = {}) {
  const events = [];
  const resolver = {
    async loadDecryptedCredential(userId, provider) {
      events.push({ type: "load", userId, provider });
      if (options.loadError) throw options.loadError;
      return options.key ?? TEST_KEY;
    },
    async recordCredentialTestResult(userId, provider, status, testedAt) {
      events.push({ type: "record", userId, provider, status, testedAt });
      if (options.recordError) throw options.recordError;
      return { last_validated_at: status === "connected" ? testedAt : null };
    },
  };
  return { resolver, events };
}

// ---------------------------------------------------------------------------
// Encryption
// ---------------------------------------------------------------------------

test("encryption key validation accepts only standard Base64 of 32 bytes", () => {
  const valid = newTestKey().toString("base64");
  const parsed = parseEncryptionKey(valid);
  assert.equal(parsed.length, 32);

  assert.throws(
    () => parseEncryptionKey(undefined),
    (error) => error.code === "missing_encryption_key",
  );
  assert.throws(
    () => parseEncryptionKey(""),
    (error) => error.code === "missing_encryption_key",
  );
  assert.throws(
    () => parseEncryptionKey("   "),
    (error) => error.code === "missing_encryption_key",
  );

  const invalidValues = [
    "not base64 !!!",
    randomBytes(16).toString("base64"),
    randomBytes(31).toString("base64"),
    randomBytes(33).toString("base64"),
    `${randomBytes(32).toString("base64")}AAAA`,
    `${"A".repeat(42)}-_`,
  ];
  for (const value of invalidValues) {
    assert.throws(
      () => parseEncryptionKey(value),
      (error) => error.code === "invalid_encryption_key",
      `Expected invalid key for ${value.slice(0, 16)}`,
    );
  }

  assert.equal(isEncryptionKeyConfigured({ AI_CREDENTIALS_ENCRYPTION_KEY: valid }), true);
  assert.equal(isEncryptionKeyConfigured({}), false);
  assert.equal(isEncryptionKeyConfigured({ AI_CREDENTIALS_ENCRYPTION_KEY: "bad" }), false);
});

test("AES-256-GCM round-trips with a unique IV and hides plaintext", () => {
  const key = newTestKey();
  const first = encryptCredential(TEST_KEY, { key });
  const second = encryptCredential(TEST_KEY, { key });

  assert.equal(first.encryptionVersion, 1);
  assert.equal(Buffer.from(first.iv, "base64").length, AES_GCM_IV_BYTES);
  assert.equal(Buffer.from(first.authTag, "base64").length, AES_GCM_TAG_BYTES);
  assert.notEqual(first.iv, second.iv);
  assert.notEqual(first.encryptedApiKey, second.encryptedApiKey);
  assert.equal(first.encryptedApiKey.includes(TEST_KEY), false);
  assert.equal(first.authTag.includes(TEST_KEY), false);

  assert.equal(decryptCredential(first, { key }), TEST_KEY);
  assert.equal(decryptCredential(second, { key }), TEST_KEY);
});

test("encryption fails closed for wrong key, tampering, AAD mismatch and bad versions", () => {
  const key = newTestKey();
  const otherKey = newTestKey();
  const aad = credentialAad(TEST_USER, "google_gemini");
  const payload = encryptCredential(TEST_KEY, { key, aad });

  const expectDecryptFailure = (input, options = { key, aad }) => {
    assert.throws(
      () => decryptCredential(input, options),
      (error) => error.code === "credential_decryption_failed",
    );
  };

  expectDecryptFailure(payload, { key: otherKey, aad });

  const flippedCiphertext = Buffer.from(payload.encryptedApiKey, "base64");
  flippedCiphertext[0] ^= 0x01;
  expectDecryptFailure({ ...payload, encryptedApiKey: flippedCiphertext.toString("base64") });

  const flippedTag = Buffer.from(payload.authTag, "base64");
  flippedTag[0] ^= 0x01;
  expectDecryptFailure({ ...payload, authTag: flippedTag.toString("base64") });

  const wrongIv = Buffer.from(payload.iv, "base64");
  wrongIv[0] ^= 0x01;
  expectDecryptFailure({ ...payload, iv: wrongIv.toString("base64") });

  expectDecryptFailure(payload, { key, aad: credentialAad(OTHER_USER, "google_gemini") });
  expectDecryptFailure(payload, { key, aad: credentialAad(TEST_USER, "nvidia_nemotron") });
  expectDecryptFailure({ ...payload, encryptionVersion: 2 });
  expectDecryptFailure({ ...payload, iv: "not-base64" });
  expectDecryptFailure({ ...payload, authTag: "" });
  expectDecryptFailure({ ...payload, encryptedApiKey: "" });
});

test("encryption reads the master key from the environment and never logs it", () => {
  const key = newTestKey();
  const env = { AI_CREDENTIALS_ENCRYPTION_KEY: key.toString("base64") };
  const payload = encryptCredential(TEST_KEY, { env });
  assert.equal(decryptCredential(payload, { env }), TEST_KEY);

  assert.throws(
    () => encryptCredential(TEST_KEY, { env: {} }),
    (error) => error.code === "missing_encryption_key",
  );
  assert.throws(
    () => encryptCredential(TEST_KEY, { env: { AI_CREDENTIALS_ENCRYPTION_KEY: "bad" } }),
    (error) => error.code === "invalid_encryption_key",
  );
  assert.throws(
    () => decryptCredential(payload, { env: {} }),
    (error) => error.code === "missing_encryption_key",
  );
});

// ---------------------------------------------------------------------------
// Model registry and schemas
// ---------------------------------------------------------------------------

test("model registry exposes the exact required providers, display names and defaults", () => {
  assert.deepEqual(
    AI_PROVIDERS.map((provider) => provider.id),
    ["google_gemini", "nvidia_nemotron"],
  );

  const gemini = getProviderDefinition("google_gemini");
  assert.equal(gemini.displayName, "Google Gemini");
  assert.equal(gemini.defaultModelId, GEMINI_MODEL);
  assert.deepEqual(
    getSelectableModels("google_gemini").map((model) => model.id),
    [GEMINI_MODEL],
  );
  assert.equal(getDefaultModel("google_gemini").displayName, "Gemini 3.5 Flash-Lite");

  const nvidia = getProviderDefinition("nvidia_nemotron");
  assert.equal(nvidia.displayName, "NVIDIA Nemotron");
  assert.equal(nvidia.defaultModelId, NVIDIA_MODEL);
  assert.deepEqual(
    getSelectableModels("nvidia_nemotron").map((model) => model.id),
    [NVIDIA_MODEL],
  );
  assert.equal(getDefaultModel("nvidia_nemotron").displayName, "Nemotron 3.5 Lightning");

  assert.equal(isAIProviderId("google_gemini"), true);
  assert.equal(isAIProviderId("nvidia_nemotron"), true);
  assert.equal(isAIProviderId("openai"), false);
  assert.equal(isModelSupported("google_gemini", GEMINI_MODEL), true);
  assert.equal(isModelSupported("google_gemini", NVIDIA_MODEL), false);
  assert.equal(isModelSupported("nvidia_nemotron", NVIDIA_MODEL), true);
  assert.equal(isModelSelectable("nvidia_nemotron", "nvidia/other-model"), false);
});

test("model resolution defaults only when no model is supplied and rejects unsupported models", () => {
  assert.equal(resolveModelSelection("google_gemini", undefined), GEMINI_MODEL);
  assert.equal(resolveModelSelection("google_gemini", null), GEMINI_MODEL);
  assert.equal(resolveModelSelection("google_gemini", "  "), GEMINI_MODEL);
  assert.equal(resolveModelSelection("nvidia_nemotron", NVIDIA_MODEL), NVIDIA_MODEL);

  assert.throws(
    () => resolveModelSelection("google_gemini", NVIDIA_MODEL),
    (error) => error.code === "unsupported_model" && error.providerId === "google_gemini",
  );
  assert.throws(
    () => resolveModelSelection("nvidia_nemotron", "gemini-3.5-flash-lite"),
    (error) => error.code === "unsupported_model",
  );
  assert.throws(
    () => getProviderDefinition("unknown"),
    (error) => error.code === "invalid_request",
  );
  assert.throws(
    () => getProviderDefinition("__proto__"),
    (error) => error.code === "invalid_request",
  );
});

test("AI input schemas validate provider, key and model and reject client-supplied overrides", () => {
  const saved = saveAiCredentialInputSchema.safeParse({
    provider: "google_gemini",
    apiKey: "  test-key-value  ",
  });
  assert.equal(saved.success, true);
  assert.equal(saved.data.apiKey, "test-key-value");

  for (const input of [
    { provider: "google_gemini", apiKey: "short" },
    { provider: "google_gemini", apiKey: "has spaces in key" },
    { provider: "openai", apiKey: "valid-key-123" },
    { provider: "google_gemini", apiKey: "valid-key-123", endpoint: "https://evil.example" },
    { provider: "google_gemini", apiKey: "valid-key-123", userId: OTHER_USER },
  ]) {
    assert.equal(
      saveAiCredentialInputSchema.safeParse(input).success,
      false,
      JSON.stringify(input),
    );
  }

  assert.equal(providerActionInputSchema.safeParse({ provider: "google_gemini" }).success, true);
  assert.equal(
    providerActionInputSchema.safeParse({ provider: "google_gemini", extra: true }).success,
    false,
  );

  assert.equal(testAiCredentialInputSchema.safeParse({ provider: "google_gemini" }).success, true);
  assert.equal(
    testAiCredentialInputSchema.safeParse({
      provider: "google_gemini",
      modelId: GEMINI_MODEL,
    }).success,
    true,
  );
  assert.equal(
    testAiCredentialInputSchema.safeParse({
      provider: "google_gemini",
      endpoint: "https://evil.example",
    }).success,
    false,
  );

  assert.equal(setActiveProviderInputSchema.safeParse({ provider: null }).success, true);
  assert.equal(
    setActiveProviderInputSchema.safeParse({ provider: "nvidia_nemotron" }).success,
    true,
  );
  assert.equal(setActiveProviderInputSchema.safeParse({ provider: "other" }).success, false);

  assert.equal(
    setPreferredModelInputSchema.safeParse({
      provider: "google_gemini",
      modelId: GEMINI_MODEL,
    }).success,
    true,
  );
  assert.equal(
    setPreferredModelInputSchema.safeParse({
      provider: "google_gemini",
      modelId: NVIDIA_MODEL,
    }).success,
    false,
  );
});

// ---------------------------------------------------------------------------
// Error normalization
// ---------------------------------------------------------------------------

test("provider errors are normalized to safe messages without leaking details", () => {
  const secret = "sk-super-secret-key-value";
  const unknown = toAIErrorInfo(new Error(`provider failed with ${secret}`));
  assert.equal(unknown.code, "unknown_error");
  assert.equal(unknown.message.includes(secret), false);

  const classified = classifyProviderError(
    { status: 401, message: `Unauthorized for ${secret}` },
    "google_gemini",
  );
  assert.equal(classified.code, "invalid_api_key");
  assert.equal(classified.providerId, "google_gemini");
  assert.equal(classified.message.includes(secret), false);
  assert.equal(toAIErrorInfo(classified).message.includes(secret), false);

  assert.equal(mapProviderHttpStatusToAIErrorCode(401), "invalid_api_key");
  assert.equal(mapProviderHttpStatusToAIErrorCode(403), "insufficient_permissions");
  assert.equal(mapProviderHttpStatusToAIErrorCode(404), "model_unavailable");
  assert.equal(mapProviderHttpStatusToAIErrorCode(408), "timeout");
  assert.equal(mapProviderHttpStatusToAIErrorCode(429), "rate_limited");
  assert.equal(mapProviderHttpStatusToAIErrorCode(500), "provider_unavailable");
  assert.equal(mapProviderHttpStatusToAIErrorCode(400, "API_KEY_INVALID"), "invalid_api_key");
  assert.equal(mapProviderHttpStatusToAIErrorCode(400, "model not found"), "model_unavailable");
  assert.equal(mapProviderHttpStatusToAIErrorCode(400, "bad request"), "invalid_request");

  assert.equal(toProviderValidationStatus("unsupported_model"), "model_unavailable");
  assert.equal(toProviderValidationStatus("timeout"), "timeout");
  assert.equal(toProviderValidationStatus("credential_missing"), null);
  assert.equal(toProviderValidationStatus("missing_encryption_key"), null);

  const timeout = classifyProviderError(
    { name: "AbortError", message: "aborted" },
    "nvidia_nemotron",
  );
  assert.equal(timeout.code, "timeout");
  const network = classifyProviderError(new TypeError("fetch failed"), "nvidia_nemotron");
  assert.equal(network.code, "provider_unavailable");
});

// ---------------------------------------------------------------------------
// Gemini adapter (mocked SDK)
// ---------------------------------------------------------------------------

function createGeminiFake({ response = { output_text: "OK" }, error = null } = {}) {
  const calls = [];
  const clientFactory = (apiKey) => ({
    interactions: {
      async create(params, options) {
        calls.push({ apiKey, params, options });
        if (error) throw error;
        return response;
      },
    },
  });
  return { clientFactory, calls };
}

test("Gemini adapter sends a minimal Interactions request with no unsupported sampling fields", async () => {
  const fake = createGeminiFake();
  const adapter = createGeminiAdapter({ clientFactory: fake.clientFactory, timeoutMs: 4321 });

  const result = await adapter.testConnection({ apiKey: TEST_KEY, modelId: GEMINI_MODEL });
  assert.deepEqual(result, { providerId: "google_gemini", modelId: GEMINI_MODEL });
  assert.equal(fake.calls.length, 1);

  const call = fake.calls[0];
  assert.equal(call.apiKey, TEST_KEY);
  assert.equal(call.options.timeout_ms, 4321);
  assert.equal(call.params.model, GEMINI_MODEL);
  assert.equal(call.params.input, GEMINI_CONNECTION_TEST_PROMPT);
  assert.equal(call.params.store, false);
  assert.equal(call.params.stream, false);
  assert.deepEqual(call.params.generation_config, {
    thinking_level: "minimal",
    max_output_tokens: GEMINI_CONNECTION_TEST_MAX_TOKENS,
  });
  for (const forbidden of [
    "temperature",
    "top_k",
    "top_p",
    "frequency_penalty",
    "presence_penalty",
    "thinking_budget",
  ]) {
    assert.equal(forbidden in call.params.generation_config, false, forbidden);
  }
});

test("Gemini adapter generates text with system instruction and output limit", async () => {
  const fake = createGeminiFake({ response: { output_text: "  Summary text  " } });
  const adapter = createGeminiAdapter({ clientFactory: fake.clientFactory });

  const result = await adapter.generateText({
    apiKey: TEST_KEY,
    request: {
      modelId: GEMINI_MODEL,
      prompt: "  Summarize this  ",
      systemInstruction: "  Be concise  ",
      maxOutputTokens: 128,
    },
  });
  assert.deepEqual(result, {
    providerId: "google_gemini",
    modelId: GEMINI_MODEL,
    text: "Summary text",
  });
  const call = fake.calls[0];
  assert.equal(call.params.input, "Summarize this");
  assert.equal(call.params.system_instruction, "Be concise");
  assert.equal(call.params.store, false);
  assert.deepEqual(call.params.generation_config, {
    thinking_level: "minimal",
    max_output_tokens: 128,
  });
});

test("Gemini adapter forces store:false on every Interactions request", async () => {
  const fake = createGeminiFake();
  const adapter = createGeminiAdapter({ clientFactory: fake.clientFactory });

  await adapter.testConnection({ apiKey: TEST_KEY, modelId: GEMINI_MODEL });
  await adapter.generateText({
    apiKey: TEST_KEY,
    request: { modelId: GEMINI_MODEL, prompt: "Hello" },
  });

  assert.equal(fake.calls.length, 2);
  for (const call of fake.calls) {
    assert.equal(Object.hasOwn(call.params, "store"), true);
    assert.equal(call.params.store, false);
  }
});

test("Gemini adapter rejects unsupported models before calling the SDK", async () => {
  const fake = createGeminiFake();
  const adapter = createGeminiAdapter({ clientFactory: fake.clientFactory });

  await assert.rejects(
    adapter.testConnection({ apiKey: TEST_KEY, modelId: NVIDIA_MODEL }),
    (error) => error.code === "unsupported_model",
  );
  assert.equal(fake.calls.length, 0);
});

test("Gemini adapter normalizes malformed responses and SDK errors safely", async () => {
  const empty = createGeminiFake({ response: { output_text: "   " } });
  await assert.rejects(
    createGeminiAdapter({ clientFactory: empty.clientFactory }).testConnection({
      apiKey: TEST_KEY,
      modelId: GEMINI_MODEL,
    }),
    (error) => error.code === "malformed_response",
  );

  const cases = [
    [{ status: 401, message: "bad key" }, "invalid_api_key"],
    [{ status: 403, message: "permission denied" }, "insufficient_permissions"],
    [{ status: 429, message: "quota" }, "rate_limited"],
    [{ status: 404, message: "model not found" }, "model_unavailable"],
    [{ status: 500, message: "server error" }, "provider_unavailable"],
    [
      { status: 400, message: "API key not valid. Please pass a valid API key." },
      "invalid_api_key",
    ],
    [{ status: 400, message: "bad input" }, "invalid_request"],
    [{ name: "AbortError", message: "aborted" }, "timeout"],
    [new TypeError("fetch failed"), "provider_unavailable"],
  ];

  for (const [sdkError, expectedCode] of cases) {
    const fake = createGeminiFake({ error: sdkError });
    const adapter = createGeminiAdapter({ clientFactory: fake.clientFactory });
    await assert.rejects(
      adapter.testConnection({ apiKey: TEST_KEY, modelId: GEMINI_MODEL }),
      (error) => {
        assert.equal(error.code, expectedCode);
        assert.equal(error.message.includes(TEST_KEY), false);
        return true;
      },
    );
  }
});

// ---------------------------------------------------------------------------
// NVIDIA adapter (mocked fetch)
// ---------------------------------------------------------------------------

function jsonResponse(status, body) {
  return {
    ok: status >= 200 && status < 300,
    status,
    async json() {
      return body;
    },
    async text() {
      return typeof body === "string" ? body : JSON.stringify(body);
    },
  };
}

function createFetchFake(handler) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    const parsedBody = JSON.parse(init.body);
    calls.push({ url, init, body: parsedBody });
    return handler({ url, init, body: parsedBody });
  };
  return { fetchImpl, calls };
}

test("NVIDIA adapter calls the fixed endpoint with stream:false and a minimal request", async () => {
  const fake = createFetchFake(() =>
    jsonResponse(200, { choices: [{ message: { content: " OK " } }] }),
  );
  const adapter = createNvidiaAdapter({ fetchImpl: fake.fetchImpl, timeoutMs: 5000 });

  const result = await adapter.testConnection({ apiKey: TEST_KEY, modelId: NVIDIA_MODEL });
  assert.deepEqual(result, { providerId: "nvidia_nemotron", modelId: NVIDIA_MODEL });
  assert.equal(fake.calls.length, 1);

  const call = fake.calls[0];
  assert.equal(call.url, NVIDIA_CHAT_COMPLETIONS_ENDPOINT);
  assert.equal(call.url, "https://integrate.api.nvidia.com/v1/chat/completions");
  assert.equal(call.init.method, "POST");
  assert.equal(call.init.headers.Authorization, `Bearer ${TEST_KEY}`);
  assert.equal(call.init.headers["Content-Type"], "application/json");
  assert.equal(call.body.model, NVIDIA_MODEL);
  assert.equal(call.body.stream, false);
  assert.equal(call.body.max_tokens, NVIDIA_CONNECTION_TEST_MAX_TOKENS);
  assert.deepEqual(call.body.messages, [{ role: "user", content: NVIDIA_CONNECTION_TEST_PROMPT }]);
  assert.deepEqual(call.body.chat_template_kwargs, { enable_thinking: false });
});

test("NVIDIA adapter generates text with optional system message and token limit", async () => {
  const fake = createFetchFake(() =>
    jsonResponse(200, { choices: [{ message: { content: "Generated answer" } }] }),
  );
  const adapter = createNvidiaAdapter({ fetchImpl: fake.fetchImpl });

  const result = await adapter.generateText({
    apiKey: TEST_KEY,
    request: {
      modelId: NVIDIA_MODEL,
      prompt: "  Explain this  ",
      systemInstruction: "  Be helpful  ",
      maxOutputTokens: 256,
    },
  });
  assert.deepEqual(result, {
    providerId: "nvidia_nemotron",
    modelId: NVIDIA_MODEL,
    text: "Generated answer",
  });
  const body = fake.calls[0].body;
  assert.equal(body.stream, false);
  assert.equal(body.max_tokens, 256);
  assert.deepEqual(body.chat_template_kwargs, { enable_thinking: false });
  assert.deepEqual(body.messages, [
    { role: "system", content: "Be helpful" },
    { role: "user", content: "Explain this" },
  ]);
});

test("NVIDIA adapter rejects unsupported models before making a network request", async () => {
  const fake = createFetchFake(() => jsonResponse(200, {}));
  const adapter = createNvidiaAdapter({ fetchImpl: fake.fetchImpl });

  await assert.rejects(
    adapter.testConnection({ apiKey: TEST_KEY, modelId: GEMINI_MODEL }),
    (error) => error.code === "unsupported_model",
  );
  assert.equal(fake.calls.length, 0);
});

test("NVIDIA adapter maps HTTP, malformed, network and timeout errors safely", async () => {
  const cases = [
    [401, "Unauthorized", "invalid_api_key"],
    [403, "Forbidden", "insufficient_permissions"],
    [429, "Too Many Requests", "rate_limited"],
    [404, "Model not found", "model_unavailable"],
    [500, "Internal Server Error", "provider_unavailable"],
    [400, "API key invalid", "invalid_api_key"],
    [400, "Invalid request payload", "invalid_request"],
  ];

  for (const [status, detail, expectedCode] of cases) {
    const fake = createFetchFake(() => jsonResponse(status, { detail }));
    const adapter = createNvidiaAdapter({ fetchImpl: fake.fetchImpl });
    await assert.rejects(
      adapter.testConnection({ apiKey: TEST_KEY, modelId: NVIDIA_MODEL }),
      (error) => {
        assert.equal(error.code, expectedCode);
        assert.equal(error.message.includes(detail), false);
        assert.equal(error.message.includes(TEST_KEY), false);
        return true;
      },
    );
  }

  const malformedJson = createNvidiaAdapter({
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      async json() {
        throw new SyntaxError("Unexpected token");
      },
      async text() {
        return "not json";
      },
    }),
  });
  await assert.rejects(
    malformedJson.testConnection({ apiKey: TEST_KEY, modelId: NVIDIA_MODEL }),
    (error) => error.code === "malformed_response",
  );

  const missingContent = createNvidiaAdapter({
    fetchImpl: async () => jsonResponse(200, { choices: [{ message: { content: "" } }] }),
  });
  await assert.rejects(
    missingContent.testConnection({ apiKey: TEST_KEY, modelId: NVIDIA_MODEL }),
    (error) => error.code === "malformed_response",
  );

  const network = createNvidiaAdapter({
    fetchImpl: async () => {
      throw new TypeError("fetch failed");
    },
  });
  await assert.rejects(
    network.testConnection({ apiKey: TEST_KEY, modelId: NVIDIA_MODEL }),
    (error) => error.code === "provider_unavailable",
  );

  const timeout = createNvidiaAdapter({
    timeoutMs: 5,
    fetchImpl: async (_url, init) =>
      new Promise((_resolve, reject) => {
        init.signal.addEventListener("abort", () => {
          reject(Object.assign(new Error("aborted"), { name: "AbortError" }));
        });
      }),
  });
  await assert.rejects(
    timeout.testConnection({ apiKey: TEST_KEY, modelId: NVIDIA_MODEL }),
    (error) => error.code === "timeout",
  );
});

// ---------------------------------------------------------------------------
// Credential vault security
// ---------------------------------------------------------------------------

test("admin Supabase client uses the secret key with isolated session and header options", () => {
  const previousUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const previousSecret = process.env.SUPABASE_SECRET_KEY;
  const fakeUrl = "https://unit-test-project.supabase.co";
  const fakeSecret = "sb_secret_unit_test_placeholder_not_a_real_key";

  process.env.NEXT_PUBLIC_SUPABASE_URL = fakeUrl;
  process.env.SUPABASE_SECRET_KEY = fakeSecret;
  try {
    const config = getSupabaseAdminConfig();
    assert.deepEqual(config, { url: fakeUrl, secretKey: fakeSecret });

    const calls = [];
    const sentinel = { tag: "admin-client" };
    const client = createIsolatedAdminClient(config, (url, key, options) => {
      calls.push({ url, key, options });
      return sentinel;
    });

    assert.equal(client, sentinel);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, fakeUrl);
    assert.equal(calls[0].key, fakeSecret);
    assert.equal(calls[0].options, ADMIN_CLIENT_OPTIONS);

    const { auth, global } = calls[0].options;
    assert.equal(auth.persistSession, false);
    assert.equal(auth.autoRefreshToken, false);
    assert.equal(auth.detectSessionInUrl, false);
    assert.equal("storage" in auth, false);
    assert.equal("accessToken" in calls[0].options, false);
    assert.deepEqual(global.headers, {});
    assert.equal(
      Object.keys(global.headers).some((name) => name.toLowerCase() === "authorization"),
      false,
    );

    process.env.SUPABASE_SECRET_KEY = "sb_publishable_placeholder_not_a_real_key";
    assert.throws(() => getSupabaseAdminConfig(), /SUPABASE_SECRET_KEY/);
  } finally {
    if (previousUrl === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    else process.env.NEXT_PUBLIC_SUPABASE_URL = previousUrl;
    if (previousSecret === undefined) delete process.env.SUPABASE_SECRET_KEY;
    else process.env.SUPABASE_SECRET_KEY = previousSecret;
  }
});

test("credential vault admin client is restricted to server-only modules", () => {
  const adminSource = readFileSync(join(SRC_ROOT, "lib", "supabase", "admin.ts"), "utf8");
  const credentialServiceSource = readFileSync(
    join(SRC_ROOT, "lib", "ai", "credential-service.ts"),
    "utf8",
  );

  assert.match(adminSource, /^import "server-only";/m);
  assert.match(credentialServiceSource, /^import "server-only";/m);
  assert.match(adminSource, /getSupabaseAdminConfig\(\)/);
  assert.match(adminSource, /createIsolatedAdminClient/);

  for (const forbidden of [
    /from ["']next\/headers["']/,
    /from ["']@supabase\/ssr["']/,
    /\bcookies\s*\(/,
    /\baccessToken\b/,
  ]) {
    assert.equal(forbidden.test(adminSource), false, `admin.ts must not contain ${forbidden}`);
  }

  const importers = listFilesRecursive(SRC_ROOT)
    .filter((file) => /\.(ts|tsx)$/.test(file))
    .filter((file) => /from\s+["']@\/lib\/supabase\/admin["']/.test(readFileSync(file, "utf8")))
    .map((file) => relative(SRC_ROOT, file).replaceAll("\\", "/"))
    .sort();
  assert.deepEqual(importers, [
    "lib/ai/credential-service.ts",
    "lib/embeddings/embedding-job-client.ts",
    "lib/enrichment/enrichment-job-client.ts",
    "lib/thumbnails/thumbnail-job-client.ts",
  ]);
  for (const importer of importers) {
    const source = readFileSync(join(SRC_ROOT, importer), "utf8");
    assert.match(source, /^import "server-only";/m, `${importer} is server-only`);
  }
});

test("Phase 4 migration keeps the credential vault service-role-only and schema-compatible", () => {
  const initial = readFileSync(join(MIGRATIONS_ROOT, "20261222001112_initial_schema.sql"), "utf8");
  const rls = readFileSync(join(MIGRATIONS_ROOT, "20261222003000_rls_policies.sql"), "utf8");
  const phase4 = readFileSync(
    join(MIGRATIONS_ROOT, "20261222010000_phase4_ai_credentials.sql"),
    "utf8",
  );

  assert.match(phase4, /create table public\.user_ai_credentials/);
  assert.match(phase4, /alter table public\.user_ai_credentials enable row level security;/);
  assert.equal(/create policy[\s\S]*?on public\.user_ai_credentials/i.test(phase4), false);
  assert.match(
    phase4,
    /revoke all on table public\.user_ai_credentials from public, anon, authenticated, service_role;/,
  );
  assert.match(
    phase4,
    /grant select, insert, update, delete on table public\.user_ai_credentials to service_role;/,
  );
  assert.match(
    phase4,
    /constraint user_ai_credentials_user_provider_key unique \(user_id, provider\)/,
  );
  assert.equal(
    /grant\s+[^;]*\s+on\s+table\s+public\.(?!user_ai_credentials)/i.test(phase4),
    false,
    "Phase 4 must not grant privileges on other public tables",
  );
  assert.equal(
    /revoke\s+[^;]*\s+on\s+table\s+public\.(?!user_ai_credentials)/i.test(phase4),
    false,
    "Phase 4 must not revoke privileges on other public tables",
  );
  assert.equal(/drop\s+(policy|table|column|role)/i.test(phase4), false);
  assert.equal(/disable\s+row\s+level\s+security/i.test(phase4), false);

  // Compatibility with the existing Phase 2 schema, policies and grants.
  assert.match(initial, /preferred_ai_provider text check/);
  for (const providerId of AI_PROVIDER_IDS) {
    assert.equal(initial.includes(`'${providerId}'`), true, providerId);
  }
  for (const status of PROVIDER_VALIDATION_STATUSES) {
    assert.equal(phase4.includes(`'${status}'`), true, status);
  }
  assert.match(initial, /create or replace function private\.set_updated_at\(\)/);
  assert.match(phase4, /for each row execute function private\.set_updated_at\(\);/);
  assert.match(
    rls,
    /grant select, insert, update on table public\.user_settings to authenticated;/,
  );
  assert.match(rls, /create policy "user_settings_update_own"/);
  assert.match(
    phase4,
    /alter table public\.user_settings\s+add column preferred_ai_model text check/,
  );
  for (const provider of AI_PROVIDERS) {
    for (const model of provider.models) {
      assert.ok(model.id.length <= 120, `${model.id} must fit preferred_ai_model`);
    }
  }
});

test("credential vault encrypts keys before storage and resets test status on replace", async () => {
  const vault = createFakeVault();
  const key = newTestKey();

  const saved = await saveCredential(vault.client, TEST_USER, "google_gemini", TEST_KEY, { key });
  assert.equal(saved.provider, "google_gemini");
  assert.equal(saved.validation_status, null);
  assert.equal(vault.rows.length, 1);

  const stored = vault.rows[0];
  assert.equal(stored.user_id, TEST_USER);
  assert.equal(stored.provider, "google_gemini");
  assert.notEqual(stored.encrypted_api_key, TEST_KEY);
  assert.equal(JSON.stringify(stored).includes(TEST_KEY), false);
  assert.equal(Buffer.from(stored.iv, "base64").length, AES_GCM_IV_BYTES);
  assert.equal(Buffer.from(stored.auth_tag, "base64").length, AES_GCM_TAG_BYTES);
  assert.equal(stored.encryption_version, 1);
  assert.equal(stored.validation_status, null);
  assert.equal(stored.last_tested_at, null);
  assert.equal(stored.last_validated_at, null);
  assert.equal(vault.calls[0].op, "upsert");
  assert.equal(vault.calls[0].options.onConflict, "user_id,provider");

  const firstCiphertext = stored.encrypted_api_key;
  const firstIv = stored.iv;

  await recordCredentialTestResult(
    vault.client,
    TEST_USER,
    "google_gemini",
    "connected",
    "2026-12-22T10:00:00.000Z",
  );
  await saveCredential(vault.client, TEST_USER, "google_gemini", TEST_KEY, { key });
  assert.equal(vault.rows.length, 1);
  assert.notEqual(vault.rows[0].encrypted_api_key, firstCiphertext);
  assert.notEqual(vault.rows[0].iv, firstIv);
  assert.equal(vault.rows[0].validation_status, null);
  assert.equal(vault.rows[0].last_tested_at, null);
  assert.equal(vault.rows[0].last_validated_at, null);
});

test("credential vault filters every query by verified user id and provider", async () => {
  const vault = createFakeVault();
  const key = newTestKey();

  await saveCredential(vault.client, TEST_USER, "google_gemini", "gemini-user-key", { key });
  await saveCredential(vault.client, OTHER_USER, "google_gemini", "other-user-key", { key });
  await saveCredential(vault.client, TEST_USER, "nvidia_nemotron", "nvidia-user-key", { key });

  const listed = await listCredentialMetadata(vault.client, TEST_USER);
  assert.equal(listed.storageReady, true);
  assert.deepEqual(listed.credentials.map((row) => row.provider).sort(), [
    "google_gemini",
    "nvidia_nemotron",
  ]);

  const listCall = vault.calls.find(
    (call) => call.op === "select" && call.columns.includes("validation_status"),
  );
  assert.ok(listCall);
  assert.deepEqual(listCall.filters, [["user_id", TEST_USER]]);
  assert.equal(listCall.columns.includes("encrypted_api_key"), false);
  assert.equal(listCall.columns.includes("iv"), false);
  assert.equal(listCall.columns.includes("auth_tag"), false);
  assert.equal(JSON.stringify(listed).includes("user-key"), false);

  assert.equal(
    await loadDecryptedCredential(vault.client, TEST_USER, "google_gemini", { key }),
    "gemini-user-key",
  );
  assert.equal(
    await loadDecryptedCredential(vault.client, TEST_USER, "nvidia_nemotron", { key }),
    "nvidia-user-key",
  );
  assert.equal(
    await loadDecryptedCredential(vault.client, OTHER_USER, "google_gemini", { key }),
    "other-user-key",
  );
  await assert.rejects(
    loadDecryptedCredential(vault.client, OTHER_USER, "nvidia_nemotron", { key }),
    (error) => error.code === "credential_missing",
  );

  const loadCall = vault.calls.findLast(
    (call) => call.op === "select" && call.columns.includes("encrypted_api_key"),
  );
  assert.deepEqual(loadCall.filters, [
    ["user_id", OTHER_USER],
    ["provider", "nvidia_nemotron"],
  ]);

  const removed = await removeCredential(vault.client, TEST_USER, "google_gemini");
  assert.equal(removed, true);
  assert.equal(vault.rows.length, 2);
  assert.equal(
    vault.rows.some((row) => row.user_id === OTHER_USER),
    true,
  );
  assert.equal(
    vault.rows.some((row) => row.user_id === TEST_USER && row.provider === "google_gemini"),
    false,
  );
  const removeCall = vault.calls.findLast((call) => call.op === "delete");
  assert.deepEqual(removeCall.filters, [
    ["user_id", TEST_USER],
    ["provider", "google_gemini"],
  ]);
});

test("credential vault fails closed when the encryption key is missing or invalid", async () => {
  const vault = createFakeVault();

  await assert.rejects(
    saveCredential(vault.client, TEST_USER, "google_gemini", TEST_KEY, { env: {} }),
    (error) => error.code === "missing_encryption_key",
  );
  await assert.rejects(
    saveCredential(vault.client, TEST_USER, "google_gemini", TEST_KEY, {
      env: { AI_CREDENTIALS_ENCRYPTION_KEY: "bad" },
    }),
    (error) => error.code === "invalid_encryption_key",
  );
  assert.equal(vault.rows.length, 0);
  assert.equal(vault.calls.length, 0);

  const key = newTestKey();
  await saveCredential(vault.client, TEST_USER, "google_gemini", TEST_KEY, { key });
  await assert.rejects(
    loadDecryptedCredential(vault.client, TEST_USER, "google_gemini", { env: {} }),
    (error) => error.code === "missing_encryption_key",
  );
  await assert.rejects(
    loadDecryptedCredential(vault.client, TEST_USER, "google_gemini", { key: newTestKey() }),
    (error) => error.code === "credential_decryption_failed",
  );
});

test("credential vault does not decrypt a row copied to another user or provider", async () => {
  const vault = createFakeVault();
  const key = newTestKey();
  await saveCredential(vault.client, TEST_USER, "google_gemini", TEST_KEY, { key });

  // Simulate a stolen/copied row reassigned to another user. The AAD still binds
  // the ciphertext to the original user, so decryption fails authentication.
  vault.rows[0].user_id = OTHER_USER;
  await assert.rejects(
    loadDecryptedCredential(vault.client, OTHER_USER, "google_gemini", { key }),
    (error) => error.code === "credential_decryption_failed",
  );

  vault.rows[0].user_id = TEST_USER;
  vault.rows[0].provider = "nvidia_nemotron";
  await assert.rejects(
    loadDecryptedCredential(vault.client, TEST_USER, "nvidia_nemotron", { key }),
    (error) => error.code === "credential_decryption_failed",
  );
});

test("credential vault keeps saved keys when a connection test fails", async () => {
  const vault = createFakeVault();
  const key = newTestKey();
  await saveCredential(vault.client, TEST_USER, "nvidia_nemotron", TEST_KEY, { key });

  const success = await recordCredentialTestResult(
    vault.client,
    TEST_USER,
    "nvidia_nemotron",
    "connected",
    "2026-12-22T10:00:00.000Z",
  );
  assert.equal(success.validation_status, "connected");
  assert.equal(success.last_validated_at, "2026-12-22T10:00:00.000Z");
  assert.equal(success.last_tested_at, "2026-12-22T10:00:00.000Z");

  const failure = await recordCredentialTestResult(
    vault.client,
    TEST_USER,
    "nvidia_nemotron",
    "invalid_api_key",
    "2026-12-22T11:00:00.000Z",
  );
  assert.equal(failure.validation_status, "invalid_api_key");
  assert.equal(failure.last_tested_at, "2026-12-22T11:00:00.000Z");
  assert.equal(failure.last_validated_at, "2026-12-22T10:00:00.000Z");
  assert.equal(vault.rows.length, 1);
  assert.equal(
    await loadDecryptedCredential(vault.client, TEST_USER, "nvidia_nemotron", { key }),
    TEST_KEY,
  );

  const updateCall = vault.calls.findLast((call) => call.op === "update");
  assert.deepEqual(updateCall.filters, [
    ["user_id", TEST_USER],
    ["provider", "nvidia_nemotron"],
  ]);
  assert.equal("encrypted_api_key" in updateCall.values, false);
  assert.equal(JSON.stringify(updateCall.values).includes(TEST_KEY), false);
});

test("credential vault reports missing Phase 4 storage without crashing", async () => {
  const missing = createFakeVault({ missingTable: true });
  const listed = await listCredentialMetadata(missing.client, TEST_USER);
  assert.deepEqual(listed, { storageReady: false, credentials: [] });

  const key = newTestKey();
  await assert.rejects(
    saveCredential(missing.client, TEST_USER, "google_gemini", TEST_KEY, { key }),
    (error) => error.code === "database_error" && error.message.includes("Phase 4 migration"),
  );
  await assert.rejects(
    loadDecryptedCredential(missing.client, TEST_USER, "google_gemini", { key }),
    (error) => error.code === "database_error" && error.message.includes("Phase 4 migration"),
  );
  assert.equal(isMissingStorageError({ code: "PGRST205" }), true);
  assert.equal(isMissingStorageError({ code: "42703" }), true);
  assert.equal(
    isMissingStorageError({ message: "Could not find the 'preferred_ai_model' column" }),
    true,
  );
  assert.equal(isMissingStorageError({ code: "23505", message: "duplicate" }), false);
});

// ---------------------------------------------------------------------------
// AI service core
// ---------------------------------------------------------------------------

test("connection test records success and returns last validated timestamp", async () => {
  resetRateLimiter();
  const { adapter, calls } = createFakeAdapter("google_gemini");
  const { resolver, events } = createFakeResolver({ key: "decrypted-key" });
  const now = () => new Date("2026-12-22T12:00:00.000Z");

  const result = await testProviderConnection(
    { credentials: resolver, getAdapter: () => adapter, now },
    TEST_USER,
    "google_gemini",
  );
  assert.equal(result.provider, "google_gemini");
  assert.equal(result.modelId, GEMINI_MODEL);
  assert.equal(result.validationStatus, "connected");
  assert.equal(result.testedAt, "2026-12-22T12:00:00.000Z");
  assert.equal(result.lastValidatedAt, "2026-12-22T12:00:00.000Z");
  assert.deepEqual(calls.test, [{ apiKey: "decrypted-key", modelId: GEMINI_MODEL }]);
  assert.deepEqual(
    events.map((event) => event.type),
    ["load", "record"],
  );
  assert.equal(events[1].status, "connected");
  assert.equal(events[1].testedAt, "2026-12-22T12:00:00.000Z");
});

test("connection test records provider failure status but never deletes the credential", async () => {
  resetRateLimiter();
  const { adapter } = createFakeAdapter("nvidia_nemotron", {
    testError: new AIError("invalid_api_key", { providerId: "nvidia_nemotron" }),
  });
  const { resolver, events } = createFakeResolver();
  const now = () => new Date("2026-12-22T12:30:00.000Z");

  await assert.rejects(
    testProviderConnection(
      { credentials: resolver, getAdapter: () => adapter, now },
      TEST_USER,
      "nvidia_nemotron",
    ),
    (error) => error.code === "invalid_api_key" && error.providerId === "nvidia_nemotron",
  );
  const record = events.find((event) => event.type === "record");
  assert.equal(record.status, "invalid_api_key");
  assert.equal(record.testedAt, "2026-12-22T12:30:00.000Z");
  assert.equal(typeof resolver.loadDecryptedCredential, "function");
  assert.equal("deleteCredential" in resolver, false);
});

test("local credential errors are not recorded as provider test failures", async () => {
  resetRateLimiter();
  const { adapter, calls } = createFakeAdapter("google_gemini");
  const { resolver, events } = createFakeResolver({
    loadError: new AIError("credential_decryption_failed"),
  });

  await assert.rejects(
    testProviderConnection(
      { credentials: resolver, getAdapter: () => adapter },
      TEST_USER,
      "google_gemini",
    ),
    (error) => error.code === "credential_decryption_failed",
  );
  assert.equal(calls.test.length, 0);
  assert.equal(
    events.some((event) => event.type === "record"),
    false,
  );
});

test("unsupported model is rejected before loading credentials or calling a provider", async () => {
  resetRateLimiter();
  const { adapter, calls } = createFakeAdapter("google_gemini");
  const { resolver, events } = createFakeResolver();

  await assert.rejects(
    testProviderConnection(
      { credentials: resolver, getAdapter: () => adapter },
      TEST_USER,
      "google_gemini",
      NVIDIA_MODEL,
    ),
    (error) => error.code === "unsupported_model",
  );
  assert.equal(calls.test.length, 0);
  assert.equal(events.length, 0);
});

test("connection tests are rate limited per user and provider", async () => {
  resetRateLimiter();
  const { adapter } = createFakeAdapter("google_gemini");
  const { resolver } = createFakeResolver();
  const deps = { credentials: resolver, getAdapter: () => adapter };

  for (let attempt = 0; attempt < 5; attempt += 1) {
    await testProviderConnection(deps, TEST_USER, "google_gemini");
  }
  await assert.rejects(
    testProviderConnection(deps, TEST_USER, "google_gemini"),
    (error) => error.code === "rate_limited",
  );
  // Another user is unaffected.
  await testProviderConnection(deps, OTHER_USER, "google_gemini");
});

test("generic text generation validates input, uses the typed adapter and is rate limited", async () => {
  resetRateLimiter();
  const { adapter, calls } = createFakeAdapter("nvidia_nemotron");
  const { resolver, events } = createFakeResolver();
  const deps = { credentials: resolver, getAdapter: () => adapter };

  const result = await generateProviderText(deps, TEST_USER, "nvidia_nemotron", {
    modelId: NVIDIA_MODEL,
    prompt: "  Hello  ",
    systemInstruction: "  System  ",
    maxOutputTokens: 64,
  });
  assert.equal(result.text, "generated text");
  assert.deepEqual(calls.generate[0], {
    apiKey: TEST_KEY,
    request: {
      modelId: NVIDIA_MODEL,
      prompt: "Hello",
      systemInstruction: "System",
      maxOutputTokens: 64,
    },
  });
  assert.deepEqual(
    events.map((event) => event.type),
    ["load"],
  );

  await assert.rejects(
    generateProviderText(deps, TEST_USER, "nvidia_nemotron", {
      modelId: NVIDIA_MODEL,
      prompt: "   ",
    }),
    (error) => error.code === "invalid_request",
  );
  await assert.rejects(
    generateProviderText(deps, TEST_USER, "nvidia_nemotron", {
      modelId: NVIDIA_MODEL,
      prompt: "Hello",
      maxOutputTokens: 0,
    }),
    (error) => error.code === "invalid_request",
  );
  await assert.rejects(
    generateProviderText(deps, TEST_USER, "nvidia_nemotron", {
      modelId: GEMINI_MODEL,
      prompt: "Hello",
    }),
    (error) => error.code === "unsupported_model",
  );

  resetRateLimiter();
  for (let attempt = 0; attempt < 10; attempt += 1) {
    await generateProviderText(deps, TEST_USER, "nvidia_nemotron", {
      modelId: NVIDIA_MODEL,
      prompt: `Request ${attempt}`,
    });
  }
  await assert.rejects(
    generateProviderText(deps, TEST_USER, "nvidia_nemotron", {
      modelId: NVIDIA_MODEL,
      prompt: "One too many",
    }),
    (error) => error.code === "rate_limited",
  );
});

// ---------------------------------------------------------------------------
// Settings summary
// ---------------------------------------------------------------------------

test("settings summary exposes safe provider metadata and defaults", () => {
  const summary = buildAISettingsSummary({
    credentials: [
      {
        id: "cred-1",
        provider: "google_gemini",
        validation_status: "connected",
        last_validated_at: "2026-12-22T10:00:00.000Z",
        last_tested_at: "2026-12-22T10:05:00.000Z",
        created_at: "2026-12-22T09:00:00.000Z",
        updated_at: "2026-12-22T10:05:00.000Z",
      },
    ],
    preferredProvider: "google_gemini",
    preferredModel: GEMINI_MODEL,
    encryptionConfigured: true,
    storageReady: true,
  });

  assert.equal(summary.activeProvider, "google_gemini");
  assert.equal(summary.selectedModelId, GEMINI_MODEL);
  assert.equal(summary.encryptionConfigured, true);
  assert.equal(summary.storageReady, true);

  const gemini = summary.providers.find((provider) => provider.id === "google_gemini");
  assert.equal(gemini.configured, true);
  assert.equal(gemini.validationStatus, "connected");
  assert.equal(gemini.lastValidatedAt, "2026-12-22T10:00:00.000Z");
  assert.equal(gemini.lastTestedAt, "2026-12-22T10:05:00.000Z");
  assert.equal(gemini.defaultModelId, GEMINI_MODEL);
  assert.equal(gemini.defaultModelDisplayName, "Gemini 3.5 Flash-Lite");
  assert.deepEqual(
    gemini.models.map((model) => model.id),
    [GEMINI_MODEL],
  );
  assert.equal(gemini.keyUrl.startsWith("https://"), true);

  const nvidia = summary.providers.find((provider) => provider.id === "nvidia_nemotron");
  assert.equal(nvidia.configured, false);
  assert.equal(nvidia.validationStatus, null);
  assert.equal(nvidia.lastValidatedAt, null);
  assert.equal(nvidia.defaultModelId, NVIDIA_MODEL);
  assert.equal(nvidia.defaultModelDisplayName, "Nemotron 3.5 Lightning");
  assert.equal(JSON.stringify(summary).includes("encrypted"), false);
});

test("active provider preference keeps a valid model on the same provider and resets on change", () => {
  assert.equal(
    resolvePreferredModelForProvider({
      currentProvider: "google_gemini",
      currentModel: GEMINI_MODEL,
      nextProvider: "google_gemini",
    }),
    GEMINI_MODEL,
  );
  assert.equal(
    resolvePreferredModelForProvider({
      currentProvider: "nvidia_nemotron",
      currentModel: NVIDIA_MODEL,
      nextProvider: "google_gemini",
    }),
    GEMINI_MODEL,
  );
  assert.equal(
    resolvePreferredModelForProvider({
      currentProvider: "google_gemini",
      currentModel: NVIDIA_MODEL,
      nextProvider: "google_gemini",
    }),
    GEMINI_MODEL,
  );
  assert.equal(
    resolvePreferredModelForProvider({
      currentProvider: "google_gemini",
      currentModel: GEMINI_MODEL,
      nextProvider: "nvidia_nemotron",
    }),
    NVIDIA_MODEL,
  );
  assert.equal(
    resolvePreferredModelForProvider({
      currentProvider: "google_gemini",
      currentModel: GEMINI_MODEL,
      nextProvider: null,
    }),
    null,
  );
});

test("settings summary falls back to defaults and hides data when storage is not ready", () => {
  const fallback = buildAISettingsSummary({
    credentials: [],
    preferredProvider: "nvidia_nemotron",
    preferredModel: GEMINI_MODEL,
    encryptionConfigured: false,
    storageReady: true,
  });
  assert.equal(fallback.activeProvider, "nvidia_nemotron");
  assert.equal(fallback.selectedModelId, NVIDIA_MODEL);
  assert.equal(fallback.encryptionConfigured, false);

  const none = buildAISettingsSummary({
    credentials: [],
    preferredProvider: null,
    preferredModel: GEMINI_MODEL,
    encryptionConfigured: true,
    storageReady: true,
  });
  assert.equal(none.activeProvider, null);
  assert.equal(none.selectedModelId, null);

  const unknown = buildAISettingsSummary({
    credentials: [],
    preferredProvider: "invalid_provider",
    preferredModel: GEMINI_MODEL,
    encryptionConfigured: true,
    storageReady: true,
  });
  assert.equal(unknown.activeProvider, null);
  assert.equal(unknown.selectedModelId, null);

  const notReady = buildAISettingsSummary({
    credentials: [
      {
        id: "cred-1",
        provider: "google_gemini",
        validation_status: "connected",
        last_validated_at: "2026-12-22T10:00:00.000Z",
        last_tested_at: "2026-12-22T10:00:00.000Z",
        created_at: "2026-12-22T09:00:00.000Z",
        updated_at: "2026-12-22T10:00:00.000Z",
      },
    ],
    preferredProvider: "google_gemini",
    preferredModel: GEMINI_MODEL,
    encryptionConfigured: true,
    storageReady: false,
  });
  assert.equal(notReady.storageReady, false);
  assert.equal(
    notReady.providers.every((provider) => provider.configured === false),
    true,
  );
});
