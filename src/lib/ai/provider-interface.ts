import type { AIProviderId, AITextGenerationRequest, AITextGenerationResult } from "@/lib/ai/types";

export interface AIConnectionTestRequest {
  apiKey: string;
  modelId: string;
}

export interface AIConnectionTestSuccess {
  providerId: AIProviderId;
  modelId: string;
}

export interface AITextGenerationProviderRequest {
  apiKey: string;
  request: AITextGenerationRequest;
}

/**
 * Common provider contract. Provider adapters own authentication, fixed
 * endpoints, request formatting, timeouts and error normalization. UI and
 * service code never see SDK or HTTP details.
 */
export interface AIProviderAdapter {
  readonly providerId: AIProviderId;
  readonly displayName: string;
  /** Validates a registry model id or throws AIError("unsupported_model"). */
  validateModel(modelId: string): string;
  testConnection(input: AIConnectionTestRequest): Promise<AIConnectionTestSuccess>;
  generateText(input: AITextGenerationProviderRequest): Promise<AITextGenerationResult>;
}
