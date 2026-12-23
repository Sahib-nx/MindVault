import {
  AIError,
  classifyProviderError,
  mapProviderHttpStatusToAIErrorCode,
} from "@/lib/ai/errors";
import { isModelSupported } from "@/lib/ai/registry";
import type {
  AIConnectionTestRequest,
  AIConnectionTestSuccess,
  AIProviderAdapter,
  AITextGenerationProviderRequest,
} from "@/lib/ai/provider-interface";
import type { AITextGenerationResult } from "@/lib/ai/types";

export const NVIDIA_CHAT_COMPLETIONS_ENDPOINT =
  "https://integrate.api.nvidia.com/v1/chat/completions";
export const NVIDIA_TIMEOUT_MS = 15_000;
export const NVIDIA_CONNECTION_TEST_PROMPT = "Reply with the single word OK.";
export const NVIDIA_CONNECTION_TEST_MAX_TOKENS = 16;

export type FetchLike = typeof fetch;

interface NvidiaChatMessage {
  role: "system" | "user";
  content: string;
}

interface NvidiaChatRequestBody {
  model: string;
  messages: NvidiaChatMessage[];
  stream: false;
  max_tokens?: number;
  chat_template_kwargs?: { enable_thinking: boolean };
}

function isAbortError(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const record = error as { name?: unknown; message?: unknown };
  const name = typeof record.name === "string" ? record.name.toLowerCase() : "";
  const message = typeof record.message === "string" ? record.message.toLowerCase() : "";
  return (
    name === "aborterror" ||
    name === "timeouterror" ||
    message.includes("aborted") ||
    message.includes("timed out")
  );
}

function extractMessageContent(payload: unknown): string {
  if (typeof payload !== "object" || payload === null) {
    throw new AIError("malformed_response", { providerId: "nvidia_nemotron" });
  }
  const choices = (payload as { choices?: unknown }).choices;
  if (!Array.isArray(choices) || choices.length === 0) {
    throw new AIError("malformed_response", { providerId: "nvidia_nemotron" });
  }
  const first = choices[0];
  if (typeof first !== "object" || first === null) {
    throw new AIError("malformed_response", { providerId: "nvidia_nemotron" });
  }
  const message = (first as { message?: unknown }).message;
  if (typeof message !== "object" || message === null) {
    throw new AIError("malformed_response", { providerId: "nvidia_nemotron" });
  }
  const content = (message as { content?: unknown }).content;
  if (typeof content !== "string" || content.trim().length === 0) {
    throw new AIError("malformed_response", { providerId: "nvidia_nemotron" });
  }
  return content.trim();
}

/**
 * NVIDIA Nemotron adapter for the fixed NVIDIA-hosted OpenAI-compatible chat
 * completions endpoint. The endpoint is never configurable by the client.
 * Non-streaming requests always send stream: false because NVIDIA defaults
 * stream to true.
 */
export function createNvidiaAdapter(options?: {
  fetchImpl?: FetchLike;
  timeoutMs?: number;
}): AIProviderAdapter {
  const timeoutMs = options?.timeoutMs ?? NVIDIA_TIMEOUT_MS;
  const fetchImpl = options?.fetchImpl ?? fetch;

  function validateModel(modelId: string): string {
    if (!isModelSupported("nvidia_nemotron", modelId)) {
      throw new AIError("unsupported_model", { providerId: "nvidia_nemotron" });
    }
    return modelId;
  }

  async function postChatCompletion(apiKey: string, body: NvidiaChatRequestBody): Promise<string> {
    const controller = new AbortController();
    let timedOut = false;
    const timeoutHandle = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);

    try {
      const response = await fetchImpl(NVIDIA_CHAT_COMPLETIONS_ENDPOINT, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      });

      if (!response.ok) {
        let detail = "";
        try {
          detail = await response.text();
        } catch {
          // Classification falls back to the status code.
        }
        const code = mapProviderHttpStatusToAIErrorCode(response.status, detail.slice(0, 4000));
        throw new AIError(code, { providerId: "nvidia_nemotron" });
      }

      let payload: unknown;
      try {
        payload = await response.json();
      } catch {
        throw new AIError("malformed_response", { providerId: "nvidia_nemotron" });
      }
      return extractMessageContent(payload);
    } catch (error) {
      if (error instanceof AIError) throw error;
      if (timedOut || isAbortError(error)) {
        throw new AIError("timeout", { providerId: "nvidia_nemotron" });
      }
      throw classifyProviderError(error, "nvidia_nemotron");
    } finally {
      clearTimeout(timeoutHandle);
    }
  }

  return {
    providerId: "nvidia_nemotron",
    displayName: "NVIDIA Nemotron",
    validateModel,

    async testConnection(input: AIConnectionTestRequest): Promise<AIConnectionTestSuccess> {
      const modelId = validateModel(input.modelId);
      await postChatCompletion(input.apiKey, {
        model: modelId,
        messages: [{ role: "user", content: NVIDIA_CONNECTION_TEST_PROMPT }],
        stream: false,
        max_tokens: NVIDIA_CONNECTION_TEST_MAX_TOKENS,
        chat_template_kwargs: { enable_thinking: false },
      });
      return { providerId: "nvidia_nemotron", modelId };
    },

    async generateText(input: AITextGenerationProviderRequest): Promise<AITextGenerationResult> {
      const modelId = validateModel(input.request.modelId);
      const prompt = input.request.prompt?.trim() ?? "";
      if (!prompt) {
        throw new AIError("invalid_request", {
          message: "The AI prompt cannot be empty.",
          providerId: "nvidia_nemotron",
        });
      }

      const messages: NvidiaChatMessage[] = [];
      const systemInstruction = input.request.systemInstruction?.trim();
      if (systemInstruction) {
        messages.push({ role: "system", content: systemInstruction });
      }
      messages.push({ role: "user", content: prompt });

      const body: NvidiaChatRequestBody = {
        model: modelId,
        messages,
        stream: false,
        // The model template enables thinking by default. Keep the generic
        // non-streaming helper in direct-answer mode; thinking would consume
        // the token budget and can leave message.content empty.
        chat_template_kwargs: { enable_thinking: false },
      };
      if (
        typeof input.request.maxOutputTokens === "number" &&
        Number.isInteger(input.request.maxOutputTokens) &&
        input.request.maxOutputTokens > 0
      ) {
        body.max_tokens = input.request.maxOutputTokens;
      }

      const text = await postChatCompletion(input.apiKey, body);
      return { providerId: "nvidia_nemotron", modelId, text };
    },
  };
}
