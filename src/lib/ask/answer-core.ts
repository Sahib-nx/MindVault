import { AIError } from "@/lib/ai/errors";
import type { AIProviderId } from "@/lib/ai/types";
import {
  ASK_EMPTY_LIBRARY_ANSWER,
  ASK_SYSTEM_INSTRUCTION,
  buildAskPrompt,
  citationsForAnswer,
  sanitizeSourceText,
  selectSources,
  type AskSource,
} from "@/lib/ask/rag-core";
import type { AskCitation, AskRetrievalInfo } from "@/lib/ask/types";
import type { Resource } from "@/types";

export interface AskRetrievalResult {
  resources: Resource[];
  appliedMode: "hybrid" | "semantic" | "keyword";
  notice: string | null;
}

export interface AskAnswerDeps {
  /** Runs the existing hybrid/semantic/keyword retrieval for the signed-in user. */
  retrieve(question: string): Promise<AskRetrievalResult>;
  /** Calls the active provider's answer model with the grounded prompt. */
  generate(input: {
    provider: AIProviderId;
    modelId: string;
    prompt: string;
    systemInstruction: string;
  }): Promise<string>;
}

export interface AskAnswerInput {
  provider: AIProviderId;
  modelId: string;
  question: string;
}

export interface AskAnswerResult {
  answer: string;
  citations: AskCitation[];
  sources: AskSource[];
  /** True when the answer cites at least one numbered source. */
  cited: boolean;
  retrieval: AskRetrievalInfo;
  answeredWithoutModel: boolean;
}

/**
 * RAG orchestration: retrieve the user's own resources, build a bounded
 * untrusted-data context, then generate a grounded answer with the active
 * provider's answer model.
 *
 * When retrieval finds nothing, the model is not called and the user gets an
 * honest "not found" answer. That prevents an ungrounded, invented reply.
 */
export async function answerAskQuestion(
  deps: AskAnswerDeps,
  input: AskAnswerInput,
): Promise<AskAnswerResult> {
  const question = sanitizeSourceText(input.question, 1000);
  if (!question) {
    throw new AIError("invalid_request", { message: "Enter a question first." });
  }

  const retrieved = await deps.retrieve(question);
  const sources = selectSources(retrieved.resources);
  const retrieval: AskRetrievalInfo = {
    mode: retrieved.appliedMode,
    resourceCount: sources.length,
    notice: retrieved.notice,
  };

  if (sources.length === 0) {
    return {
      answer: ASK_EMPTY_LIBRARY_ANSWER,
      citations: [],
      sources: [],
      cited: false,
      retrieval,
      answeredWithoutModel: true,
    };
  }

  const prompt = buildAskPrompt(question, sources);
  const answer = await deps.generate({
    provider: input.provider,
    modelId: input.modelId,
    prompt,
    systemInstruction: ASK_SYSTEM_INSTRUCTION,
  });

  const text = typeof answer === "string" ? answer.trim() : "";
  if (!text) {
    throw new AIError("malformed_response", {
      message: "The provider returned an empty answer. Try again.",
      providerId: input.provider,
    });
  }

  const { citations, cited } = citationsForAnswer(sources, text);
  return {
    answer: text,
    citations,
    sources,
    cited,
    retrieval,
    answeredWithoutModel: false,
  };
}
