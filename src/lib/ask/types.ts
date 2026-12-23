/**
 * Client-safe Ask MindVault types.
 *
 * These shapes cross the server/client boundary. They never carry API keys,
 * vectors, prompts or raw provider payloads.
 */

import type { AIProviderId } from "@/lib/ai/types";

export interface AskCitation {
  resourceId: string;
  title: string;
  /** Original saved URL, opened in a new tab. */
  url: string;
  /** Link to the MindVault resource detail page. */
  href: string;
  type: string;
  platform: string;
  /** True only when the answer cites this source with [n]. */
  cited: boolean;
}

export interface AskMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  citations: AskCitation[];
  provider: AIProviderId | null;
  model: string | null;
  retrievalMode: "hybrid" | "semantic" | "keyword" | null;
  createdAt: string;
}

export interface AskConversationSummary {
  id: string;
  title: string;
  updatedAt: string;
  provider: AIProviderId | null;
  model: string | null;
}

export interface AskConversation {
  id: string;
  title: string;
  messages: AskMessage[];
}

/** Safe provider/embedding state shown at the top of /ask. */
export interface AskProviderInfo {
  activeProvider: AIProviderId | null;
  activeProviderDisplayName: string | null;
  answerModelId: string | null;
  answerModelDisplayName: string | null;
  embeddingModelDisplayName: string | null;
  credentialConfigured: boolean;
  encryptionConfigured: boolean;
  /** True when hybrid/semantic retrieval can run for the active provider. */
  semanticAvailable: boolean;
  /** Safe explanation of why retrieval/semantic search is limited. */
  availabilityMessage: string;
}

export interface AskRetrievalInfo {
  mode: "hybrid" | "semantic" | "keyword";
  resourceCount: number;
  /** Set when retrieval degraded, e.g. keyword-only fallback. */
  notice: string | null;
}

export interface AskAnswerPayload {
  conversationId: string;
  conversationTitle: string;
  message: AskMessage;
  retrieval: AskRetrievalInfo;
  /** True when the model was not called because no sources matched. */
  answeredWithoutModel: boolean;
  /** True when the answer cited at least one retrieved source. */
  cited: boolean;
}
