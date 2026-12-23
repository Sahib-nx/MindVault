import { AIError } from "@/lib/ai/errors";
import { credentialAad, decryptCredential, encryptCredential } from "@/lib/ai/encryption";
import {
  AI_PROVIDER_IDS,
  PROVIDER_VALIDATION_STATUSES,
  type AIProviderId,
  type ProviderValidationStatus,
} from "@/lib/ai/types";

export const USER_AI_CREDENTIALS_TABLE = "user_ai_credentials";

const METADATA_COLUMNS =
  "id, provider, validation_status, last_validated_at, last_tested_at, created_at, updated_at";
const SECRET_COLUMNS = "encrypted_api_key, iv, auth_tag, encryption_version";

export interface VaultError {
  code?: string | null;
  message?: string | null;
}

export interface VaultResult<T> {
  data: T | null;
  error: VaultError | null;
}

export interface VaultQuery<T = Record<string, unknown>> extends PromiseLike<VaultResult<T>> {
  select(columns?: string): VaultQuery<T>;
  eq(column: string, value: string): VaultQuery<T>;
  upsert(values: Record<string, unknown>, options?: { onConflict?: string }): VaultQuery<T>;
  update(values: Record<string, unknown>): VaultQuery<T>;
  delete(): VaultQuery<T>;
  maybeSingle(): PromiseLike<VaultResult<T>>;
  single(): PromiseLike<VaultResult<T>>;
}

/**
 * Minimal structural interface for the Supabase admin client, limited to the
 * credential vault table. Unit tests pass an in-memory implementation.
 */
export interface VaultClient {
  from(table: string): VaultQuery;
}

export interface CredentialMetadataRow {
  id: string;
  provider: AIProviderId;
  validation_status: ProviderValidationStatus | null;
  last_validated_at: string | null;
  last_tested_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface CredentialMetadataList {
  storageReady: boolean;
  credentials: CredentialMetadataRow[];
}

export interface CredentialVaultOptions {
  /** Test override. Production uses AI_CREDENTIALS_ENCRYPTION_KEY. */
  key?: Buffer;
  /** Test override for the environment map. Production uses process.env. */
  env?: Record<string, string | undefined>;
}

const PROVIDER_SET = new Set<string>(AI_PROVIDER_IDS);
const STATUS_SET = new Set<string>(PROVIDER_VALIDATION_STATUSES);

function isProviderId(value: unknown): value is AIProviderId {
  return typeof value === "string" && PROVIDER_SET.has(value);
}

function isValidationStatus(value: unknown): value is ProviderValidationStatus {
  return typeof value === "string" && STATUS_SET.has(value);
}

function asTimestamp(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function assertUserId(userId: string): string {
  const value = typeof userId === "string" ? userId.trim() : "";
  if (!value) {
    throw new AIError("unauthorized");
  }
  return value;
}

function assertProvider(provider: AIProviderId): AIProviderId {
  if (!isProviderId(provider)) {
    throw new AIError("invalid_request", { message: "That AI provider is not supported." });
  }
  return provider;
}

/**
 * Detects both PostgREST schema-cache errors and raw Postgres errors for a
 * missing Phase 4 table or column. Used to keep older databases usable while
 * showing a clear "migration needed" notice.
 */
export function isMissingStorageError(error: VaultError | null | undefined): boolean {
  if (!error) return false;
  const code = error.code ?? "";
  if (code === "42P01" || code === "42703" || code === "PGRST204" || code === "PGRST205") {
    return true;
  }
  const message = (error.message ?? "").toLowerCase();
  return (
    message.includes("could not find the table") ||
    message.includes("could not find the 'preferred_ai_model' column") ||
    message.includes('relation "user_ai_credentials" does not exist') ||
    message.includes('column "preferred_ai_model" does not exist')
  );
}

function databaseError(error: VaultError | null | undefined, fallback: string): AIError {
  if (isMissingStorageError(error)) {
    return new AIError("database_error", {
      message:
        "AI credential storage is not set up yet. Apply the Phase 4 migration in Supabase and try again.",
      cause: error ?? undefined,
    });
  }
  return new AIError("database_error", { message: fallback, cause: error ?? undefined });
}

function sanitizeMetadataRow(row: Record<string, unknown>): CredentialMetadataRow | null {
  if (!isProviderId(row.provider)) return null;
  return {
    id: typeof row.id === "string" ? row.id : "",
    provider: row.provider,
    validation_status: isValidationStatus(row.validation_status) ? row.validation_status : null,
    last_validated_at: asTimestamp(row.last_validated_at),
    last_tested_at: asTimestamp(row.last_tested_at),
    created_at: asTimestamp(row.created_at) ?? "",
    updated_at: asTimestamp(row.updated_at) ?? "",
  };
}

/**
 * Lists non-secret credential metadata for one verified user. The query selects
 * only metadata columns, never ciphertext or IVs, and always filters by user_id.
 */
export async function listCredentialMetadata(
  client: VaultClient,
  userId: string,
): Promise<CredentialMetadataList> {
  const ownerId = assertUserId(userId);
  const { data, error } = await client
    .from(USER_AI_CREDENTIALS_TABLE)
    .select(METADATA_COLUMNS)
    .eq("user_id", ownerId);

  if (error) {
    if (isMissingStorageError(error)) return { storageReady: false, credentials: [] };
    throw databaseError(error, "Could not load AI provider settings. Try again.");
  }

  const rows = Array.isArray(data) ? data : [];
  const credentials: CredentialMetadataRow[] = [];
  for (const row of rows) {
    if (typeof row !== "object" || row === null) continue;
    const sanitized = sanitizeMetadataRow(row as Record<string, unknown>);
    if (sanitized) credentials.push(sanitized);
  }
  return { storageReady: true, credentials };
}

/**
 * Encrypts and upserts one provider key for the verified user. Replacing a key
 * clears previous test status so a stale "connected" badge cannot survive a key
 * change. The plaintext key is never written to the database.
 */
export async function saveCredential(
  client: VaultClient,
  userId: string,
  provider: AIProviderId,
  apiKey: string,
  options?: CredentialVaultOptions,
): Promise<CredentialMetadataRow> {
  const ownerId = assertUserId(userId);
  const providerId = assertProvider(provider);
  const plaintext = typeof apiKey === "string" ? apiKey.trim() : "";
  if (!plaintext) {
    throw new AIError("invalid_request", { message: "Enter a valid API key." });
  }

  const encrypted = encryptCredential(plaintext, {
    key: options?.key,
    env: options?.env,
    aad: credentialAad(ownerId, providerId),
  });

  const { data, error } = await client
    .from(USER_AI_CREDENTIALS_TABLE)
    .upsert(
      {
        user_id: ownerId,
        provider: providerId,
        encrypted_api_key: encrypted.encryptedApiKey,
        iv: encrypted.iv,
        auth_tag: encrypted.authTag,
        encryption_version: encrypted.encryptionVersion,
        validation_status: null,
        last_tested_at: null,
        last_validated_at: null,
      },
      { onConflict: "user_id,provider" },
    )
    .select(METADATA_COLUMNS)
    .single();

  if (error) {
    throw databaseError(error, "Could not save the API key. Try again.");
  }
  if (!data) {
    throw databaseError(null, "Could not save the API key. Try again.");
  }
  const sanitized = sanitizeMetadataRow(data as Record<string, unknown>);
  if (!sanitized) {
    throw new AIError("database_error", {
      message: "Could not save the API key. Try again.",
    });
  }
  return sanitized;
}

/** Removes one provider key for the verified user. Returns true when a row existed. */
export async function removeCredential(
  client: VaultClient,
  userId: string,
  provider: AIProviderId,
): Promise<boolean> {
  const ownerId = assertUserId(userId);
  const providerId = assertProvider(provider);

  const { data, error } = await client
    .from(USER_AI_CREDENTIALS_TABLE)
    .delete()
    .eq("user_id", ownerId)
    .eq("provider", providerId)
    .select("id")
    .maybeSingle();

  if (error) {
    throw databaseError(error, "Could not remove the API key. Try again.");
  }
  return Boolean(data);
}

/**
 * Loads and decrypts one provider key for the verified user. The AAD binds the
 * ciphertext to this user id and provider, so a row copied to another user or
 * provider fails authentication.
 */
export async function loadDecryptedCredential(
  client: VaultClient,
  userId: string,
  provider: AIProviderId,
  options?: CredentialVaultOptions,
): Promise<string> {
  const ownerId = assertUserId(userId);
  const providerId = assertProvider(provider);

  const { data, error } = await client
    .from(USER_AI_CREDENTIALS_TABLE)
    .select(SECRET_COLUMNS)
    .eq("user_id", ownerId)
    .eq("provider", providerId)
    .maybeSingle();

  if (error) {
    throw databaseError(error, "Could not read the saved API key. Try again.");
  }
  if (!data) {
    throw new AIError("credential_missing");
  }

  const row = data as Record<string, unknown>;
  if (
    typeof row.encrypted_api_key !== "string" ||
    typeof row.iv !== "string" ||
    typeof row.auth_tag !== "string" ||
    typeof row.encryption_version !== "number"
  ) {
    throw new AIError("credential_decryption_failed");
  }

  const plaintext = decryptCredential(
    {
      encryptedApiKey: row.encrypted_api_key,
      iv: row.iv,
      authTag: row.auth_tag,
      encryptionVersion: row.encryption_version,
    },
    {
      key: options?.key,
      env: options?.env,
      aad: credentialAad(ownerId, providerId),
    },
  );

  if (!plaintext) throw new AIError("credential_decryption_failed");
  return plaintext;
}

/**
 * Records the outcome of a real provider connection test. Failures only update
 * status and last_tested_at; the encrypted credential row is never deleted and
 * the last successful validation timestamp is preserved.
 */
export async function recordCredentialTestResult(
  client: VaultClient,
  userId: string,
  provider: AIProviderId,
  status: ProviderValidationStatus,
  testedAt: string,
): Promise<CredentialMetadataRow | null> {
  const ownerId = assertUserId(userId);
  const providerId = assertProvider(provider);
  if (!isValidationStatus(status)) {
    throw new AIError("invalid_request", { message: "Unknown credential test status." });
  }
  if (typeof testedAt !== "string" || Number.isNaN(new Date(testedAt).getTime())) {
    throw new AIError("invalid_request", { message: "Invalid test timestamp." });
  }

  const update: Record<string, unknown> = {
    validation_status: status,
    last_tested_at: testedAt,
  };
  if (status === "connected") {
    update.last_validated_at = testedAt;
  }

  const { data, error } = await client
    .from(USER_AI_CREDENTIALS_TABLE)
    .update(update)
    .eq("user_id", ownerId)
    .eq("provider", providerId)
    .select(METADATA_COLUMNS)
    .maybeSingle();

  if (error) {
    throw databaseError(error, "Could not save the connection test result. Try again.");
  }
  if (!data) return null;
  return sanitizeMetadataRow(data as Record<string, unknown>);
}
