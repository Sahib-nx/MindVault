import "server-only";

import { createHash } from "node:crypto";

import {
  loadDecryptedCredentialForUser,
  listCredentialMetadataForUser,
} from "@/lib/ai/credential-service";
import { isEncryptionKeyConfigured } from "@/lib/ai/encryption";
import { AIError } from "@/lib/ai/errors";
import { checkRateLimit } from "@/lib/ai/rate-limit";
import { getProviderDefinition, isAIProviderId } from "@/lib/ai/registry";
import type { AIProviderId } from "@/lib/ai/types";
import { EMBEDDING_MAX_QUERY_CHARS } from "@/lib/embeddings/config";
import { QueryEmbeddingCache } from "@/lib/embeddings/query-cache";
import { getEmbeddingProviderAdapter } from "@/lib/embeddings/provider-factory";
import {
  GEMINI_EMBEDDING_CONFIG,
  findEmbeddingConfigForProvider,
  getEmbeddingConfigForProvider,
} from "@/lib/embeddings/registry";
import {
  emptyEmbeddingStatus,
  isMissingEmbeddingStorageError,
  parseEmbeddingStatusRows,
} from "@/lib/embeddings/status-utils";
import type {
  EmbeddingConfig,
  EmbeddingSettingsSummary,
  EmbeddingStatusSummary,
} from "@/lib/embeddings/types";
import { formatEmbeddingVector } from "@/lib/embeddings/vector";
import { createClient } from "@/lib/supabase/server";

type Supabase = Awaited<ReturnType<typeof createClient>>;

const QUERY_EMBEDDING_RATE_LIMIT = { limit: 60, windowMs: 60_000 } as const;

const queryEmbeddingCache = new QueryEmbeddingCache({ maxEntries: 128, ttlMs: 5 * 60_000 });

export interface ActiveEmbeddingContext {
  provider: AIProviderId | null;
  config: EmbeddingConfig | null;
  answerModelId: string | null;
}

/**
 * Central active-provider resolver for embeddings.
 *
 * Reads the user's own `user_settings.preferred_ai_provider` through the RLS
 * client and maps it to the one verified embedding space for that provider.
 * Every semantic search, query embedding and worker run goes through this
 * resolution, so an NVIDIA answer can never search with Gemini vectors.
 */
export async function loadActiveEmbeddingContext(
  userId: string,
  existingClient?: Supabase,
): Promise<ActiveEmbeddingContext> {
  let preferredProvider: unknown = null;
  try {
    const supabase = existingClient ?? (await createClient());
    const { data, error } = await supabase
      .from("user_settings")
      .select("preferred_ai_provider")
      .eq("user_id", userId)
      .maybeSingle();
    if (!error && data) {
      preferredProvider = (data as { preferred_ai_provider?: unknown }).preferred_ai_provider;
    }
  } catch {
    preferredProvider = null;
  }

  const provider = isAIProviderId(preferredProvider) ? preferredProvider : null;
  if (!provider) return { provider: null, config: null, answerModelId: null };

  const config = findEmbeddingConfigForProvider(provider);
  if (!config) return { provider, config: null, answerModelId: null };

  let answerModelId: string | null = null;
  try {
    answerModelId = getProviderDefinition(provider).defaultModelId;
  } catch {
    answerModelId = null;
  }

  return { provider, config, answerModelId };
}

/** Loads aggregate embedding counts for one embedding space. */
export async function loadEmbeddingStatus(
  supabase: Supabase,
  config: EmbeddingConfig,
): Promise<EmbeddingStatusSummary> {
  const { data, error } = await supabase.rpc("get_my_embedding_status", {
    p_provider: config.provider,
    p_model: config.model,
    p_embedding_version: config.embeddingVersion,
  });

  if (error) {
    if (isMissingEmbeddingStorageError(error)) return emptyEmbeddingStatus(false);
    throw new AIError("database_error", {
      message: "Could not load embedding status. Try again.",
      cause: error,
    });
  }

  return parseEmbeddingStatusRows(data, true);
}

/**
 * Safe embedding settings/status summary for the signed-in user.
 *
 * The embedding contract always follows the active text-generation provider.
 * No credential material is read here: only metadata presence for that one
 * provider, so the UI can explain what is missing.
 */
export async function loadEmbeddingSettingsSummary(
  userId: string,
  existingClient?: Supabase,
): Promise<EmbeddingSettingsSummary> {
  const supabase = existingClient ?? (await createClient());
  const context = await loadActiveEmbeddingContext(userId, supabase);

  let status: EmbeddingStatusSummary;
  try {
    status = context.config
      ? await loadEmbeddingStatus(supabase, context.config)
      : emptyEmbeddingStatus(false);
  } catch {
    status = emptyEmbeddingStatus(false);
  }

  let credentialConfigured = false;
  if (userId && context.provider) {
    try {
      const metadata = await listCredentialMetadataForUser(userId);
      credentialConfigured = metadata.storageReady
        ? metadata.credentials.some((row) => row.provider === context.provider)
        : false;
    } catch {
      credentialConfigured = false;
    }
  }

  let activeProviderDisplayName: string | null = null;
  let answerModelDisplayName: string | null = null;
  let embeddingModelDisplayName: string | null = null;
  if (context.provider) {
    try {
      const definition = getProviderDefinition(context.provider);
      activeProviderDisplayName = definition.displayName;
      answerModelDisplayName =
        definition.models.find((model) => model.id === context.answerModelId)?.displayName ?? null;
    } catch {
      activeProviderDisplayName = null;
    }
    embeddingModelDisplayName = context.config ? describeEmbeddingModel(context.config) : null;
  }

  return {
    activeProvider: context.provider,
    activeProviderDisplayName,
    answerModelId: context.answerModelId,
    answerModelDisplayName,
    config: context.config,
    embeddingModelDisplayName,
    status,
    credentialConfigured,
    encryptionConfigured: isEncryptionKeyConfigured(),
  };
}

/** Human-readable embedding model label, never an API identifier. */
export function describeEmbeddingModel(config: EmbeddingConfig): string {
  // Compare against the registry, not a repeated string literal.
  return config.provider === GEMINI_EMBEDDING_CONFIG.provider
    ? "Gemini Embedding 001"
    : "Nemotron 3.5 Embed 1B";
}

function queryCacheKey(userId: string, config: EmbeddingConfig, query: string): string {
  return createHash("sha256")
    .update(
      `${userId}:${config.provider}:${config.model}:${config.embeddingVersion}:${query}`,
      "utf8",
    )
    .digest("hex");
}

/**
 * Creates a query embedding with the ACTIVE provider's embedding model and the
 * user's encrypted BYOK key for that same provider.
 */
export async function getQueryEmbeddingForUser(
  userId: string,
  rawQuery: string,
  config: EmbeddingConfig,
): Promise<string> {
  const query = typeof rawQuery === "string" ? rawQuery.trim() : "";
  if (!query) {
    throw new AIError("invalid_request", {
      message: "Enter a search query first.",
      providerId: config.provider,
    });
  }
  if (query.length > EMBEDDING_MAX_QUERY_CHARS) {
    throw new AIError("invalid_request", {
      message: `Keep semantic search queries under ${EMBEDDING_MAX_QUERY_CHARS} characters.`,
      providerId: config.provider,
    });
  }

  const cacheKey = queryCacheKey(userId, config, query);
  const cached = queryEmbeddingCache.get(cacheKey);
  if (cached) return cached;

  const limit = checkRateLimit(`embeddings:query:${userId}`, QUERY_EMBEDDING_RATE_LIMIT);
  if (!limit.allowed) {
    throw new AIError("rate_limited", {
      message: "Too many semantic searches. Wait a moment and try again.",
      providerId: config.provider,
    });
  }

  const apiKey = await loadDecryptedCredentialForUser(userId, config.provider);
  const adapter = getEmbeddingProviderAdapter(config.provider);
  if (adapter.modelId !== config.model || adapter.dimensions !== config.dimensions) {
    throw new AIError("unsupported_model", { providerId: config.provider });
  }

  let result;
  try {
    result = await adapter.embedQuery({ apiKey, text: query });
  } catch (error) {
    if (error instanceof AIError) throw error;
    throw new AIError("unknown_error", { providerId: config.provider });
  }

  if (
    result.dimensions !== config.dimensions ||
    result.modelId !== config.model ||
    result.providerId !== config.provider
  ) {
    throw new AIError("malformed_response", { providerId: config.provider });
  }

  let vector: string;
  try {
    vector = formatEmbeddingVector(result.values, config.dimensions);
  } catch {
    throw new AIError("malformed_response", { providerId: config.provider });
  }

  queryEmbeddingCache.set(cacheKey, vector);
  return vector;
}

/** Test helper: clears the in-process query embedding cache. */
export function clearQueryEmbeddingCache(): void {
  queryEmbeddingCache.clear();
}

/** Exported for tests: verifies both verified spaces resolve unchanged. */
export function activeEmbeddingConfigFor(provider: AIProviderId): EmbeddingConfig {
  return getEmbeddingConfigForProvider(provider);
}
