import { AIError } from "@/lib/ai/errors";
import { AI_PROVIDER_IDS, type AIProviderId } from "@/lib/ai/types";

export interface AIModelDefinition {
  id: string;
  displayName: string;
  description: string;
  /** Model is verified as supported by the provider integration. */
  supported: boolean;
  /** Model can be selected by users in Settings. */
  selectable: boolean;
  /** The provider's default model. */
  isDefault: boolean;
}

export interface AIProviderDefinition {
  id: AIProviderId;
  displayName: string;
  description: string;
  keyUrl: string;
  keyLinkLabel: string;
  defaultModelId: string;
  models: readonly AIModelDefinition[];
}

/**
 * Central typed model registry.
 *
 * Only models verified against official provider documentation are listed.
 * Provider adapters use the exact API model identifiers from this registry;
 * display names are for the UI only. To add a model later, add an entry here
 * and (when needed) map its parameters in the provider adapter.
 */
const GOOGLE_GEMINI_MODELS: readonly AIModelDefinition[] = [
  {
    id: "gemini-3.5-flash-lite",
    displayName: "Gemini 3.5 Flash-Lite",
    description: "Fast, low-cost Gemini model with minimal thinking by default.",
    supported: true,
    selectable: true,
    isDefault: true,
  },
];

const NVIDIA_NEMOTRON_MODELS: readonly AIModelDefinition[] = [
  {
    id: "nvidia/nemotron-3.5-lightning-30b-a3b",
    displayName: "Nemotron 3.5 Lightning",
    description: "NVIDIA Nemotron 3.5 Lightning 30B A3B served through the NVIDIA API.",
    supported: true,
    selectable: true,
    isDefault: true,
  },
];

export const AI_PROVIDER_DEFINITIONS: Record<AIProviderId, AIProviderDefinition> = {
  google_gemini: {
    id: "google_gemini",
    displayName: "Google Gemini",
    description: "Google Gemini models through the Gemini Developer API.",
    keyUrl: "https://aistudio.google.com/apikey",
    keyLinkLabel: "Get a Gemini API key",
    defaultModelId: "gemini-3.5-flash-lite",
    models: GOOGLE_GEMINI_MODELS,
  },
  nvidia_nemotron: {
    id: "nvidia_nemotron",
    displayName: "NVIDIA Nemotron",
    description: "NVIDIA Nemotron models through the NVIDIA-hosted API.",
    keyUrl: "https://build.nvidia.com/settings/api-keys",
    keyLinkLabel: "Get an NVIDIA API key",
    defaultModelId: "nvidia/nemotron-3.5-lightning-30b-a3b",
    models: NVIDIA_NEMOTRON_MODELS,
  },
};

export const AI_PROVIDERS: readonly AIProviderDefinition[] = AI_PROVIDER_IDS.map(
  (id) => AI_PROVIDER_DEFINITIONS[id],
);

export function isAIProviderId(value: unknown): value is AIProviderId {
  return typeof value === "string" && (AI_PROVIDER_IDS as readonly string[]).includes(value);
}

export function getProviderDefinition(providerId: AIProviderId): AIProviderDefinition {
  if (!isAIProviderId(providerId)) {
    throw new AIError("invalid_request", { message: "That AI provider is not supported." });
  }
  const definition = AI_PROVIDER_DEFINITIONS[providerId];
  if (!definition) {
    throw new AIError("invalid_request", { message: "That AI provider is not supported." });
  }
  return definition;
}

export function getSupportedModels(providerId: AIProviderId): AIModelDefinition[] {
  return getProviderDefinition(providerId).models.filter((model) => model.supported);
}

export function getSelectableModels(providerId: AIProviderId): AIModelDefinition[] {
  return getProviderDefinition(providerId).models.filter(
    (model) => model.supported && model.selectable,
  );
}

export function getDefaultModel(providerId: AIProviderId): AIModelDefinition {
  const definition = getProviderDefinition(providerId);
  const model = definition.models.find(
    (item) => item.id === definition.defaultModelId && item.supported && item.isDefault,
  );
  if (!model) {
    throw new AIError("model_unavailable", { providerId });
  }
  return model;
}

export function getModelDefinition(
  providerId: AIProviderId,
  modelId: string,
): AIModelDefinition | null {
  return getProviderDefinition(providerId).models.find((model) => model.id === modelId) ?? null;
}

export function isModelSupported(providerId: AIProviderId, modelId: string): boolean {
  const model = getModelDefinition(providerId, modelId);
  return Boolean(model?.supported);
}

export function isModelSelectable(providerId: AIProviderId, modelId: string): boolean {
  const model = getModelDefinition(providerId, modelId);
  return Boolean(model?.supported && model.selectable);
}

/**
 * Resolves an explicit model selection or falls back to the provider default
 * only when no model was provided. An unsupported model is rejected, never
 * silently replaced.
 */
export function resolveModelSelection(providerId: AIProviderId, modelId?: string | null): string {
  if (modelId === undefined || modelId === null || modelId.trim() === "") {
    return getDefaultModel(providerId).id;
  }
  const trimmed = modelId.trim();
  if (!isModelSelectable(providerId, trimmed)) {
    throw new AIError("unsupported_model", { providerId });
  }
  return trimmed;
}
