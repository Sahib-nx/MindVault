import "server-only";

import {
  generateProviderText,
  testProviderConnection,
  type AICredentialResolver,
  type AIServiceDeps,
} from "@/lib/ai/ai-service-core";
import {
  loadDecryptedCredentialForUser,
  recordCredentialTestResultForUser,
} from "@/lib/ai/credential-service";
import type {
  AIConnectionTestData,
  AIProviderId,
  AITextGenerationRequest,
  AITextGenerationResult,
} from "@/lib/ai/types";

const credentials: AICredentialResolver = {
  loadDecryptedCredential: loadDecryptedCredentialForUser,
  async recordCredentialTestResult(userId, provider, status, testedAt) {
    const row = await recordCredentialTestResultForUser(userId, provider, status, testedAt);
    return row ? { last_validated_at: row.last_validated_at } : null;
  },
};

const deps: AIServiceDeps = { credentials };

/** Server-only connection test for the signed-in user's saved provider key. */
export function testProviderConnectionForUser(
  userId: string,
  providerId: AIProviderId,
  modelId?: string | null,
): Promise<AIConnectionTestData> {
  return testProviderConnection(deps, userId, providerId, modelId);
}

/**
 * Server-only generic text generation entry point. It is intentionally not
 * wired to any Phase 4 UI; later phases call it for explicit user actions.
 */
export function generateTextForUser(
  userId: string,
  providerId: AIProviderId,
  request: AITextGenerationRequest,
): Promise<AITextGenerationResult> {
  return generateProviderText(deps, userId, providerId, request);
}
