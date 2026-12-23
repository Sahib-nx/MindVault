import {
  PROVIDER_VALIDATION_STATUSES,
  type AIErrorCode,
  type AIErrorInfo,
  type AIProviderId,
  type ProviderValidationStatus,
} from "@/lib/ai/types";

/**
 * Safe user-facing messages for every AI error code. Raw provider errors,
 * stack traces and credentials are never placed in these messages.
 */
export const AI_ERROR_MESSAGES: Record<AIErrorCode, string> = {
  missing_encryption_key:
    "AI credential encryption is not configured on the server. Set AI_CREDENTIALS_ENCRYPTION_KEY and restart the app.",
  invalid_encryption_key:
    "AI credential encryption is misconfigured. AI_CREDENTIALS_ENCRYPTION_KEY must be a Base64-encoded 32-byte key.",
  credential_decryption_failed:
    "The saved API key could not be decrypted. Remove the credential and save it again.",
  credential_missing: "No API key is saved for this provider. Add one in Settings → AI Providers.",
  invalid_api_key: "The provider rejected this API key. Check the key and try again.",
  insufficient_permissions:
    "This API key does not have permission to use the selected provider or model.",
  model_unavailable: "The selected model is not available for this provider.",
  unsupported_model: "The selected model is not supported for this provider.",
  rate_limited: "The provider rate limit was reached. Wait a moment and try again.",
  provider_unavailable: "The provider is temporarily unavailable. Try again later.",
  timeout: "The provider did not respond in time. Try again.",
  malformed_response: "The provider returned an unexpected response.",
  invalid_request: "The AI request was rejected. Check the selected model and try again.",
  unauthorized: "Your session has ended. Sign in again and retry.",
  database_error: "Could not reach the AI credential vault. Try again.",
  unknown_error: "The AI provider request failed. Try again.",
};

export class AIError extends Error {
  readonly code: AIErrorCode;
  readonly providerId?: AIProviderId;

  constructor(
    code: AIErrorCode,
    options?: { message?: string; providerId?: AIProviderId; cause?: unknown },
  ) {
    super(
      options?.message ?? AI_ERROR_MESSAGES[code],
      options?.cause !== undefined ? { cause: options.cause } : undefined,
    );
    this.name = "AIError";
    this.code = code;
    this.providerId = options?.providerId;
  }
}

/**
 * Converts any thrown value into a serializable, safe error shape. Unknown
 * errors never expose their message, stack or cause.
 */
export function toAIErrorInfo(error: unknown): AIErrorInfo {
  if (error instanceof AIError) {
    return {
      code: error.code,
      message: error.message,
      ...(error.providerId ? { provider: error.providerId } : {}),
    };
  }
  return { code: "unknown_error", message: AI_ERROR_MESSAGES.unknown_error };
}

const PROVIDER_STATUS_SET = new Set<string>(PROVIDER_VALIDATION_STATUSES);

/** Maps an error code to a credential validation status, when recordable. */
export function toProviderValidationStatus(code: AIErrorCode): ProviderValidationStatus | null {
  if (code === "unsupported_model") return "model_unavailable";
  return PROVIDER_STATUS_SET.has(code) ? (code as ProviderValidationStatus) : null;
}

function readStatus(error: unknown): number | undefined {
  if (typeof error !== "object" || error === null) return undefined;
  const record = error as Record<string, unknown>;
  for (const key of ["status", "statusCode"]) {
    const value = record[key];
    if (typeof value === "number" && Number.isFinite(value)) return value;
  }
  const response = record.response;
  if (typeof response === "object" && response !== null) {
    const status = (response as Record<string, unknown>).status;
    if (typeof status === "number" && Number.isFinite(status)) return status;
  }
  return undefined;
}

function readErrorText(error: unknown): string {
  if (error instanceof Error) return `${error.name} ${error.message}`.toLowerCase();
  if (typeof error === "string") return error.toLowerCase();
  if (typeof error === "object" && error !== null) {
    const message = (error as Record<string, unknown>).message;
    if (typeof message === "string") return message.toLowerCase();
  }
  return "";
}

/**
 * Maps an HTTP status (and optional provider detail, used only for
 * classification) to a safe normalized error code. The detail is never stored
 * or returned.
 */
export function mapProviderHttpStatusToAIErrorCode(status: number, detail?: string): AIErrorCode {
  const text = (detail ?? "").toLowerCase();

  if (status === 401) return "invalid_api_key";
  if (status === 403) return "insufficient_permissions";
  if (status === 408) return "timeout";
  if (status === 429) return "rate_limited";
  if (status === 404) return "model_unavailable";
  if (status >= 500) return "provider_unavailable";

  if (status === 400 || status === 422) {
    if (
      text.includes("api_key_invalid") ||
      text.includes("api key not valid") ||
      text.includes("invalid api key") ||
      (text.includes("api key") &&
        (text.includes("invalid") || text.includes("not valid") || text.includes("expired")))
    ) {
      return "invalid_api_key";
    }
    if (text.includes("permission") || text.includes("forbidden")) {
      return "insufficient_permissions";
    }
    if (
      text.includes("resource_exhausted") ||
      text.includes("rate limit") ||
      text.includes("quota")
    ) {
      return "rate_limited";
    }
    if (
      text.includes("model") &&
      (text.includes("not found") ||
        text.includes("not supported") ||
        text.includes("unavailable") ||
        text.includes("does not exist") ||
        text.includes("invalid"))
    ) {
      return "model_unavailable";
    }
    return "invalid_request";
  }

  return "unknown_error";
}

/**
 * Normalizes provider SDK/network errors into an AIError with a safe message.
 * The original error is kept only as an internal cause for server diagnostics.
 */
export function classifyProviderError(error: unknown, providerId: AIProviderId): AIError {
  if (error instanceof AIError) return error;

  const status = readStatus(error);
  const text = readErrorText(error);

  if (status !== undefined) {
    return new AIError(mapProviderHttpStatusToAIErrorCode(status, text), {
      providerId,
      cause: error,
    });
  }

  if (
    text.includes("timeout") ||
    text.includes("timed out") ||
    text.includes("abort") ||
    text.includes("etimedout")
  ) {
    return new AIError("timeout", { providerId, cause: error });
  }

  if (
    text.includes("fetch failed") ||
    text.includes("network") ||
    text.includes("econn") ||
    text.includes("enotfound") ||
    text.includes("socket") ||
    text.includes("connection")
  ) {
    return new AIError("provider_unavailable", { providerId, cause: error });
  }

  return new AIError("unknown_error", { providerId, cause: error });
}
