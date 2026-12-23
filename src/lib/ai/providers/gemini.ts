import { GoogleGenAI } from "@google/genai";

import { AIError, classifyProviderError } from "@/lib/ai/errors";
import { isModelSupported } from "@/lib/ai/registry";
import type {
  AIConnectionTestRequest,
  AIConnectionTestSuccess,
  AIProviderAdapter,
  AITextGenerationProviderRequest,
} from "@/lib/ai/provider-interface";
import type { AITextGenerationResult } from "@/lib/ai/types";

export const GEMINI_TIMEOUT_MS = 15_000;
export const GEMINI_CONNECTION_TEST_PROMPT = "Reply with the single word OK.";
export const GEMINI_CONNECTION_TEST_MAX_TOKENS = 16;

/** Minimal client shape used by the adapter so tests can inject a mock. */
export interface GeminiInteractionParams {
  model: string;
  input: string;
  system_instruction?: string;
  generation_config?: {
    thinking_level?: "minimal" | "low" | "medium" | "high";
    max_output_tokens?: number;
  };
  stream?: false;
}

export interface GeminiInteractionResponse {
  output_text?: string;
}

export interface GeminiClientLike {
  interactions: {
    create(
      params: GeminiInteractionParams & { store: false },
      options?: { timeout_ms?: number },
    ): Promise<GeminiInteractionResponse>;
  };
}

export type GeminiClientFactory = (apiKey: string) => GeminiClientLike;

function defaultClientFactory(apiKey: string, timeoutMs: number): GeminiClientLike {
  const client = new GoogleGenAI({
    apiKey,
    httpOptions: { timeout: timeoutMs },
  });
  return client as unknown as GeminiClientLike;
}

/**
 * Google Gemini adapter using the official @google/genai SDK and the
 * Interactions API. Only verified registry models are accepted, and no
 * sampling parameters that Gemini 3.5 Flash-Lite rejects or ignores are sent.
 */
export function createGeminiAdapter(options?: {
  clientFactory?: GeminiClientFactory;
  timeoutMs?: number;
}): AIProviderAdapter {
  const timeoutMs = options?.timeoutMs ?? GEMINI_TIMEOUT_MS;
  const clientFactory =
    options?.clientFactory ?? ((apiKey: string) => defaultClientFactory(apiKey, timeoutMs));

  function validateModel(modelId: string): string {
    if (!isModelSupported("google_gemini", modelId)) {
      throw new AIError("unsupported_model", { providerId: "google_gemini" });
    }
    return modelId;
  }

  async function runInteraction(apiKey: string, params: GeminiInteractionParams): Promise<string> {
    try {
      const client = clientFactory(apiKey);
      // Force server-side interaction storage off in one place so no current or
      // future call through this adapter can opt in or accidentally omit it.
      const interaction = await client.interactions.create(
        { ...params, store: false },
        { timeout_ms: timeoutMs },
      );
      const text =
        typeof interaction?.output_text === "string" ? interaction.output_text.trim() : "";
      if (!text) {
        throw new AIError("malformed_response", { providerId: "google_gemini" });
      }
      return text;
    } catch (error) {
      if (error instanceof AIError) throw error;
      throw classifyProviderError(error, "google_gemini");
    }
  }

  return {
    providerId: "google_gemini",
    displayName: "Google Gemini",
    validateModel,

    async testConnection(input: AIConnectionTestRequest): Promise<AIConnectionTestSuccess> {
      const modelId = validateModel(input.modelId);
      await runInteraction(input.apiKey, {
        model: modelId,
        input: GEMINI_CONNECTION_TEST_PROMPT,
        generation_config: {
          thinking_level: "minimal",
          max_output_tokens: GEMINI_CONNECTION_TEST_MAX_TOKENS,
        },
        stream: false,
      });
      return { providerId: "google_gemini", modelId };
    },

    async generateText(input: AITextGenerationProviderRequest): Promise<AITextGenerationResult> {
      const modelId = validateModel(input.request.modelId);
      const prompt = input.request.prompt?.trim() ?? "";
      if (!prompt) {
        throw new AIError("invalid_request", {
          message: "The AI prompt cannot be empty.",
          providerId: "google_gemini",
        });
      }

      const generationConfig: NonNullable<GeminiInteractionParams["generation_config"]> = {
        thinking_level: "minimal",
      };
      if (
        typeof input.request.maxOutputTokens === "number" &&
        Number.isInteger(input.request.maxOutputTokens) &&
        input.request.maxOutputTokens > 0
      ) {
        generationConfig.max_output_tokens = input.request.maxOutputTokens;
      }

      const systemInstruction = input.request.systemInstruction?.trim();
      const text = await runInteraction(input.apiKey, {
        model: modelId,
        input: prompt,
        ...(systemInstruction ? { system_instruction: systemInstruction } : {}),
        generation_config: generationConfig,
        stream: false,
      });

      return { providerId: "google_gemini", modelId, text };
    },
  };
}
