import { AIError, classifyProviderError, toProviderValidationStatus } from "@/lib/ai/errors";
import { getProviderAdapter } from "@/lib/ai/provider-factory";
import type { AIProviderAdapter } from "@/lib/ai/provider-interface";
import { checkRateLimit } from "@/lib/ai/rate-limit";
import { getProviderDefinition, resolveModelSelection } from "@/lib/ai/registry";
import type {
  AIConnectionTestData,
  AIProviderId,
  AITextGenerationRequest,
  AITextGenerationResult,
  ProviderValidationStatus,
} from "@/lib/ai/types";

export const AI_TEST_RATE_LIMIT = { limit: 5, windowMs: 60_000 } as const;
export const AI_GENERATE_RATE_LIMIT = { limit: 10, windowMs: 60_000 } as const;

export interface AICredentialResolver {
  loadDecryptedCredential(userId: string, provider: AIProviderId): Promise<string>;
  recordCredentialTestResult(
    userId: string,
    provider: AIProviderId,
    status: ProviderValidationStatus,
    testedAt: string,
  ): Promise<{ last_validated_at: string | null } | null>;
}

export interface AIServiceDeps {
  credentials: AICredentialResolver;
  getAdapter?: (providerId: AIProviderId) => AIProviderAdapter;
  now?: () => Date;
}

function assertRateLimit(key: string, limit: number, windowMs: number): void {
  const result = checkRateLimit(key, { limit, windowMs });
  if (!result.allowed) {
    throw new AIError("rate_limited", {
      message: "Too many AI requests. Wait a minute and try again.",
    });
  }
}

/**
 * Tests a saved provider credential against the real provider with a minimal
 * request. Local credential/encryption errors are never recorded. Provider
 * failures update status metadata only and never delete the saved credential.
 */
export async function testProviderConnection(
  deps: AIServiceDeps,
  userId: string,
  providerId: AIProviderId,
  modelId?: string | null,
): Promise<AIConnectionTestData> {
  getProviderDefinition(providerId);
  assertRateLimit(
    `ai:test:${userId}:${providerId}`,
    AI_TEST_RATE_LIMIT.limit,
    AI_TEST_RATE_LIMIT.windowMs,
  );

  const resolvedModelId = resolveModelSelection(providerId, modelId);
  const adapter = deps.getAdapter?.(providerId) ?? getProviderAdapter(providerId);
  adapter.validateModel(resolvedModelId);

  // Missing key, decryption failure or encryption-key misconfiguration happens
  // before any provider call and is not recorded as a provider test result.
  const apiKey = await deps.credentials.loadDecryptedCredential(userId, providerId);
  const testedAt = (deps.now?.() ?? new Date()).toISOString();

  try {
    const success = await adapter.testConnection({ apiKey, modelId: resolvedModelId });
    const recorded = await deps.credentials.recordCredentialTestResult(
      userId,
      providerId,
      "connected",
      testedAt,
    );
    return {
      provider: providerId,
      modelId: success.modelId,
      validationStatus: "connected",
      testedAt,
      lastValidatedAt: recorded?.last_validated_at ?? testedAt,
    };
  } catch (error) {
    const aiError = error instanceof AIError ? error : classifyProviderError(error, providerId);
    const status = toProviderValidationStatus(aiError.code);
    if (status) {
      try {
        await deps.credentials.recordCredentialTestResult(userId, providerId, status, testedAt);
      } catch {
        // Best effort: the provider failure is the actionable result for the user.
      }
    }
    throw aiError;
  }
}

/**
 * Generic server-side text generation for future MindVault AI features.
 * Phase 4 does not call this from any UI flow; no AI enrichment happens on save.
 */
export async function generateProviderText(
  deps: AIServiceDeps,
  userId: string,
  providerId: AIProviderId,
  request: AITextGenerationRequest,
): Promise<AITextGenerationResult> {
  getProviderDefinition(providerId);
  assertRateLimit(
    `ai:generate:${userId}:${providerId}`,
    AI_GENERATE_RATE_LIMIT.limit,
    AI_GENERATE_RATE_LIMIT.windowMs,
  );

  const prompt = typeof request.prompt === "string" ? request.prompt.trim() : "";
  if (!prompt) {
    throw new AIError("invalid_request", { message: "The AI prompt cannot be empty." });
  }
  if (prompt.length > 20_000) {
    throw new AIError("invalid_request", { message: "The AI prompt is too long." });
  }

  const systemInstruction =
    typeof request.systemInstruction === "string" ? request.systemInstruction.trim() : "";
  if (systemInstruction.length > 8_000) {
    throw new AIError("invalid_request", { message: "The system instruction is too long." });
  }

  if (request.maxOutputTokens !== undefined) {
    if (
      !Number.isInteger(request.maxOutputTokens) ||
      request.maxOutputTokens < 1 ||
      request.maxOutputTokens > 8_192
    ) {
      throw new AIError("invalid_request", {
        message: "maxOutputTokens must be an integer between 1 and 8192.",
      });
    }
  }

  const modelId = resolveModelSelection(providerId, request.modelId);
  const adapter = deps.getAdapter?.(providerId) ?? getProviderAdapter(providerId);
  adapter.validateModel(modelId);

  const apiKey = await deps.credentials.loadDecryptedCredential(userId, providerId);
  try {
    return await adapter.generateText({
      apiKey,
      request: {
        modelId,
        prompt,
        ...(systemInstruction ? { systemInstruction } : {}),
        ...(request.maxOutputTokens !== undefined
          ? { maxOutputTokens: request.maxOutputTokens }
          : {}),
      },
    });
  } catch (error) {
    if (error instanceof AIError) throw error;
    throw classifyProviderError(error, providerId);
  }
}
