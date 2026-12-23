/**
 * Shared AI provider types.
 *
 * This module is safe to import from client components: it contains only
 * identifiers, literal unions and serializable result/summary shapes. No
 * provider SDKs, credentials or server-only helpers live here.
 */

export const AI_PROVIDER_IDS = ["google_gemini", "nvidia_nemotron"] as const;
export type AIProviderId = (typeof AI_PROVIDER_IDS)[number];

export const AI_ERROR_CODES = [
  "missing_encryption_key",
  "invalid_encryption_key",
  "credential_decryption_failed",
  "credential_missing",
  "invalid_api_key",
  "insufficient_permissions",
  "model_unavailable",
  "unsupported_model",
  "rate_limited",
  "provider_unavailable",
  "timeout",
  "malformed_response",
  "invalid_request",
  "unauthorized",
  "database_error",
  "unknown_error",
] as const;
export type AIErrorCode = (typeof AI_ERROR_CODES)[number];

/**
 * Outcomes that can be recorded on a stored credential after a real
 * connection test. Local credential/encryption errors are never recorded.
 */
export const PROVIDER_VALIDATION_STATUSES = [
  "connected",
  "invalid_api_key",
  "insufficient_permissions",
  "model_unavailable",
  "rate_limited",
  "provider_unavailable",
  "timeout",
  "malformed_response",
  "invalid_request",
  "unknown_error",
] as const;
export type ProviderValidationStatus = (typeof PROVIDER_VALIDATION_STATUSES)[number];

export interface AIErrorInfo {
  code: AIErrorCode;
  /** Safe, user-facing message. Never contains provider secrets or raw errors. */
  message: string;
  provider?: AIProviderId;
}

export type AIResult<T> = { ok: true; data: T } | { ok: false; error: AIErrorInfo };

/** One model offered by a provider. */
export interface AIModelSummary {
  id: string;
  displayName: string;
  description: string;
  isDefault: boolean;
}

/** Safe provider state sent to the settings UI. Never includes key material. */
export interface AIProviderSummary {
  id: AIProviderId;
  displayName: string;
  description: string;
  keyUrl: string;
  keyLinkLabel: string;
  defaultModelId: string;
  defaultModelDisplayName: string;
  models: AIModelSummary[];
  configured: boolean;
  validationStatus: ProviderValidationStatus | null;
  lastValidatedAt: string | null;
  lastTestedAt: string | null;
}

export interface AISettingsSummary {
  activeProvider: AIProviderId | null;
  selectedModelId: string | null;
  providers: AIProviderSummary[];
  encryptionConfigured: boolean;
  /** False when the Phase 4 migration has not been applied yet. */
  storageReady: boolean;
}

/** Provider-agnostic text generation request used by the server-side AI service. */
export interface AITextGenerationRequest {
  modelId: string;
  prompt: string;
  systemInstruction?: string;
  maxOutputTokens?: number;
}

export interface AITextGenerationResult {
  providerId: AIProviderId;
  modelId: string;
  text: string;
}

export interface AIConnectionTestData {
  provider: AIProviderId;
  modelId: string;
  validationStatus: "connected";
  testedAt: string;
  lastValidatedAt: string;
}

export interface AIActionResult<T = null> {
  ok: boolean;
  data?: T;
  error?: string;
  code?: AIErrorCode | "auth" | "invalid";
}
