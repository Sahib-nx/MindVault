import type { CredentialMetadataRow } from "@/lib/ai/credential-vault";
import {
  AI_PROVIDERS,
  getDefaultModel,
  getSelectableModels,
  isAIProviderId,
  isModelSelectable,
} from "@/lib/ai/registry";
import type { AIProviderId, AIProviderSummary, AISettingsSummary } from "@/lib/ai/types";

export interface ActiveProviderPreferenceInput {
  currentProvider: unknown;
  currentModel: unknown;
  nextProvider: AIProviderId | null;
}

/**
 * Chooses the model preference when the active provider changes. Keeping the
 * same provider preserves a valid selected model; switching providers (or
 * clearing the provider) falls back to the new provider's default model.
 */
export function resolvePreferredModelForProvider(
  input: ActiveProviderPreferenceInput,
): string | null {
  if (input.nextProvider === null) return null;
  if (
    input.currentProvider === input.nextProvider &&
    typeof input.currentModel === "string" &&
    isModelSelectable(input.nextProvider, input.currentModel)
  ) {
    return input.currentModel;
  }
  return getDefaultModel(input.nextProvider).id;
}

export interface AISettingsSummaryInput {
  credentials: CredentialMetadataRow[];
  preferredProvider: unknown;
  preferredModel: unknown;
  encryptionConfigured: boolean;
  storageReady: boolean;
}

/**
 * Builds the safe settings summary sent to the client. Only provider metadata
 * and timestamps are included; ciphertext, IVs, auth tags and plaintext keys
 * never enter this shape.
 */
export function buildAISettingsSummary(input: AISettingsSummaryInput): AISettingsSummary {
  const byProvider = new Map<string, CredentialMetadataRow>();
  if (input.storageReady) {
    for (const row of input.credentials) {
      byProvider.set(row.provider, row);
    }
  }

  const providers: AIProviderSummary[] = AI_PROVIDERS.map((definition) => {
    const row = byProvider.get(definition.id);
    return {
      id: definition.id,
      displayName: definition.displayName,
      description: definition.description,
      keyUrl: definition.keyUrl,
      keyLinkLabel: definition.keyLinkLabel,
      defaultModelId: getDefaultModel(definition.id).id,
      defaultModelDisplayName: getDefaultModel(definition.id).displayName,
      models: getSelectableModels(definition.id).map((model) => ({
        id: model.id,
        displayName: model.displayName,
        description: model.description,
        isDefault: model.isDefault,
      })),
      configured: Boolean(row),
      validationStatus: row?.validation_status ?? null,
      lastValidatedAt: row?.last_validated_at ?? null,
      lastTestedAt: row?.last_tested_at ?? null,
    };
  });

  const activeProvider = isAIProviderId(input.preferredProvider) ? input.preferredProvider : null;
  let selectedModelId: string | null = null;
  if (activeProvider) {
    selectedModelId =
      typeof input.preferredModel === "string" &&
      isModelSelectable(activeProvider, input.preferredModel)
        ? input.preferredModel
        : getDefaultModel(activeProvider).id;
  }

  return {
    activeProvider,
    selectedModelId,
    providers,
    encryptionConfigured: input.encryptionConfigured,
    storageReady: input.storageReady,
  };
}
