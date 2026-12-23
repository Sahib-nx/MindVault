"use client";

import * as React from "react";
import {
  ArrowUpRight,
  Bot,
  CircleAlert,
  CornerDownLeft,
  ExternalLink,
  History,
  Loader2,
  MessageSquare,
  MoreHorizontal,
  Pencil,
  Plus,
  RotateCcw,
  Send,
  Sparkles,
  Square,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  deleteConversationAction,
  loadConversationAction,
  renameConversationAction,
} from "@/features/ask/actions";
import { fetchWithTimeout, isAbortError, isTimeoutError } from "@/lib/client-request";
import type {
  AskAnswerPayload,
  AskCitation,
  AskConversationSummary,
  AskMessage,
  AskProviderInfo,
} from "@/lib/ask/types";
import { ASK_QUESTION_MAX_LENGTH } from "@/lib/ask/schemas";

const ASK_SUGGESTIONS = [
  "What have I saved about learning Python?",
  "Summarize the resources I saved about web development.",
  "Which saved resources discuss database security?",
  "What should I revisit from my learning collection?",
  "Compare the resources I saved about AI development.",
];

interface ApiSuccess {
  ok: true;
  data: AskAnswerPayload;
  userMessage: AskMessage;
  provider: {
    id: string;
    displayName: string;
    modelId: string;
    modelDisplayName: string;
  };
}

interface ApiFailure {
  ok: false;
  code?: string;
  error?: string;
}

let optimisticCounter = 0;
function optimisticId(prefix: string): string {
  optimisticCounter += 1;
  return `${prefix}-${optimisticCounter}`;
}

function toUserMessage(question: string): AskMessage {
  return {
    id: optimisticId("pending-user"),
    role: "user",
    content: question,
    citations: [],
    provider: null,
    model: null,
    retrievalMode: null,
    createdAt: new Date().toISOString(),
  };
}

function CitationList({
  citations,
  label,
  hint,
}: {
  citations: AskCitation[];
  label: string;
  hint: string;
}) {
  return (
    <div className="border-border mt-3 border-t pt-3">
      <p className="text-muted-foreground text-[11px] font-semibold tracking-[0.12em] uppercase">
        {label}
      </p>
      <p className="text-muted-foreground mt-1 text-[11px] leading-relaxed">{hint}</p>
      <ul className="mt-2 flex flex-col gap-2">
        {citations.map((citation, index) => (
          <li
            key={`${citation.resourceId}-${index}`}
            className="border-border bg-muted/30 flex flex-col gap-1 rounded-lg border p-2.5"
          >
            <a
              href={citation.href}
              className="hover:text-primary text-sm font-medium break-words hover:underline"
            >
              {citation.title}
            </a>
            <div className="text-muted-foreground flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
              <span className="capitalize">
                {citation.type} · {citation.platform}
              </span>
              {citation.url && (
                <a
                  href={citation.url}
                  target="_blank"
                  rel="noreferrer noopener"
                  className="hover:text-foreground inline-flex items-center gap-1 hover:underline"
                >
                  <ExternalLink className="size-3" aria-hidden />
                  Original link
                </a>
              )}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

function MessageBubble({ message }: { message: AskMessage }) {
  if (message.role === "user") {
    return (
      <div className="flex justify-end">
        <div className="bg-primary text-primary-foreground max-w-[85%] rounded-2xl rounded-br-md px-4 py-2.5 text-sm leading-relaxed whitespace-pre-wrap shadow-sm">
          {message.content}
        </div>
      </div>
    );
  }

  const citedCitations = message.citations.filter((citation) => citation.cited);
  const retrievedOnly = message.citations.filter((citation) => !citation.cited);

  return (
    <div className="flex items-start gap-3">
      <span className="bg-accent text-accent-foreground mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg">
        <Bot className="size-4" aria-hidden />
      </span>
      <div className="border-border bg-background/60 max-w-[88%] min-w-0 flex-1 rounded-2xl rounded-tl-md border p-4 text-sm leading-relaxed">
        <p className="whitespace-pre-wrap">{message.content}</p>

        {citedCitations.length > 0 && (
          <CitationList
            citations={citedCitations}
            label="Cited in this answer"
            hint="The answer refers to these saved resources by number."
          />
        )}

        {retrievedOnly.length > 0 && (
          <CitationList
            citations={retrievedOnly}
            label="Also retrieved, not cited"
            hint="These saved resources were found for your question, but the answer does not cite them. They are not evidence for a specific statement."
          />
        )}

        <div className="text-muted-foreground mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px]">
          <span>
            {message.model ? `Answered by ${message.model}` : "Answer provider no longer recorded"}
          </span>
          {message.retrievalMode && (
            <span>
              Retrieval:{" "}
              {message.retrievalMode === "hybrid"
                ? "keyword + semantic"
                : message.retrievalMode === "semantic"
                  ? "semantic"
                  : "keyword only"}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}

export function AskView({
  initialConversations,
  providerInfo,
}: {
  initialConversations: AskConversationSummary[];
  providerInfo: AskProviderInfo;
}) {
  const [conversations, setConversations] =
    React.useState<AskConversationSummary[]>(initialConversations);
  const [activeId, setActiveId] = React.useState<string | null>(null);
  const [conversationTitle, setConversationTitle] = React.useState<string | null>(null);
  const [messages, setMessages] = React.useState<AskMessage[]>([]);
  const [input, setInput] = React.useState("");
  const [sending, setSending] = React.useState(false);
  const [loadingConversation, setLoadingConversation] = React.useState(false);
  const [error, setError] = React.useState<{ message: string; question: string } | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);
  const [historyOpen, setHistoryOpen] = React.useState(false);
  const [renameTarget, setRenameTarget] = React.useState<AskConversationSummary | null>(null);
  const [renameValue, setRenameValue] = React.useState("");
  const [renamePending, setRenamePending] = React.useState(false);
  const [deleteTarget, setDeleteTarget] = React.useState<AskConversationSummary | null>(null);
  const [deletePending, setDeletePending] = React.useState(false);

  const scrollRef = React.useRef<HTMLDivElement>(null);
  const abortRef = React.useRef<AbortController | null>(null);
  const textareaRef = React.useRef<HTMLTextAreaElement>(null);
  const requestSeq = React.useRef(0);
  const conversationSeq = React.useRef(0);
  const pendingOptimisticRef = React.useRef<string | null>(null);

  const configured = Boolean(
    providerInfo.activeProvider &&
    providerInfo.credentialConfigured &&
    providerInfo.encryptionConfigured,
  );
  const activeConversation = conversations.find((item) => item.id === activeId) ?? null;

  React.useEffect(() => {
    const container = scrollRef.current;
    if (!container) return;
    const reduceMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    container.scrollTo({
      top: container.scrollHeight,
      behavior: reduceMotion ? "auto" : "smooth",
    });
  }, [messages, sending]);

  React.useEffect(() => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    textarea.style.height = "auto";
    textarea.style.height = `${Math.min(textarea.scrollHeight, 160)}px`;
  }, [input]);

  React.useEffect(() => {
    return () => {
      requestSeq.current += 1;
      const controller = abortRef.current;
      abortRef.current = null;
      controller?.abort();
    };
  }, []);

  const resetConversation = () => {
    requestSeq.current += 1;
    conversationSeq.current += 1;
    const controller = abortRef.current;
    abortRef.current = null;
    controller?.abort();
    pendingOptimisticRef.current = null;
    setSending(false);
    setLoadingConversation(false);
    setMessages([]);
    setActiveId(null);
    setConversationTitle(null);
    setError(null);
    setNotice(null);
    setInput("");
  };

  const upsertConversation = (summary: AskConversationSummary) => {
    setConversations((current) => [summary, ...current.filter((item) => item.id !== summary.id)]);
  };

  const handleSelectConversation = async (conversation: AskConversationSummary) => {
    if (sending) {
      toast.error("Stop the current answer first");
      return;
    }
    const seq = ++conversationSeq.current;
    setLoadingConversation(true);
    setError(null);
    setNotice(null);
    setHistoryOpen(false);
    try {
      const result = await loadConversationAction({ conversationId: conversation.id });
      if (seq !== conversationSeq.current) return;
      if (!result.ok || !result.data) {
        toast.error("Could not load conversation", {
          description: result.error ?? "Try again.",
        });
        return;
      }
      setActiveId(result.data.id);
      setConversationTitle(result.data.title);
      setMessages(result.data.messages);
    } catch {
      if (seq === conversationSeq.current) {
        toast.error("Could not load conversation", {
          description: "Check your connection and try again.",
        });
      }
    } finally {
      if (seq === conversationSeq.current) setLoadingConversation(false);
    }
  };

  const sendQuestion = async (raw: string) => {
    const question = raw.trim();
    if (!question) {
      toast.error("Type a question first");
      return;
    }
    if (question.length > ASK_QUESTION_MAX_LENGTH) {
      toast.error(`Questions must be ${ASK_QUESTION_MAX_LENGTH} characters or fewer`);
      return;
    }
    if (sending || loadingConversation || abortRef.current) return;

    const requestId = ++requestSeq.current;
    setError(null);
    setNotice(null);
    setInput("");
    setSending(true);

    const optimistic = toUserMessage(question);
    pendingOptimisticRef.current = optimistic.id;
    setMessages((current) => [...current, optimistic]);

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      // 60 s safety timeout. The server has its own shorter provider timeouts,
      // so this only fires when the connection itself stops responding.
      const response = await fetchWithTimeout(
        "/api/ask",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ question, conversationId: activeId }),
        },
        { timeoutMs: 60_000, signal: controller.signal },
      );

      const payload = (await response.json().catch(() => null)) as ApiSuccess | ApiFailure | null;
      if (requestId !== requestSeq.current) return;

      if (!response.ok || !payload || payload.ok !== true) {
        const message =
          (payload && payload.ok === false && payload.error) ||
          "Could not get an answer. Try again.";
        pendingOptimisticRef.current = null;
        setMessages((current) => current.filter((message) => message.id !== optimistic.id));
        setError({ message, question });
        return;
      }

      const { data, userMessage } = payload;
      pendingOptimisticRef.current = null;
      setMessages((current) => [
        ...current.filter((message) => message.id !== optimistic.id),
        userMessage,
        data.message,
      ]);
      setActiveId(data.conversationId);
      setConversationTitle(data.conversationTitle);
      upsertConversation({
        id: data.conversationId,
        title: data.conversationTitle,
        updatedAt: new Date().toISOString(),
        provider: data.message.provider,
        model: data.message.model,
      });

      if (data.answeredWithoutModel) {
        setNotice(
          "No saved resources matched this question, so the model was not called. No answer was invented.",
        );
      } else if (data.retrieval.notice) {
        setNotice(data.retrieval.notice);
      } else if (data.retrieval.mode === "keyword") {
        setNotice(
          "Semantic retrieval was unavailable, so keyword search was used. The answer may miss resources that only match by meaning.",
        );
      }
    } catch (caught) {
      if (requestId !== requestSeq.current) return;
      pendingOptimisticRef.current = null;
      setMessages((current) => current.filter((message) => message.id !== optimistic.id));
      if (isAbortError(caught)) {
        toast.success("Generation stopped");
        return;
      }
      setError({
        message: isTimeoutError(caught)
          ? "The assistant took too long to answer. Your question is still here, so you can retry."
          : "Could not reach the assistant. Check your connection and try again.",
        question,
      });
    } finally {
      if (requestId === requestSeq.current) {
        if (abortRef.current === controller) abortRef.current = null;
        setSending(false);
      }
    }
  };

  const stopGeneration = () => {
    const controller = abortRef.current;
    if (!controller) return;
    requestSeq.current += 1;
    abortRef.current = null;
    const pendingId = pendingOptimisticRef.current;
    pendingOptimisticRef.current = null;
    controller.abort();
    setSending(false);
    if (pendingId) {
      setMessages((current) => current.filter((message) => message.id !== pendingId));
    }
    toast.success("Generation stopped");
  };

  const handleRename = async () => {
    if (!renameTarget) return;
    const title = renameValue.trim();
    if (!title) return;
    setRenamePending(true);
    try {
      const result = await renameConversationAction({
        conversationId: renameTarget.id,
        title,
      });
      if (!result.ok) {
        toast.error("Could not rename conversation", { description: result.error });
        return;
      }
      setConversations((current) =>
        current.map((item) => (item.id === renameTarget.id ? { ...item, title } : item)),
      );
      if (activeId === renameTarget.id) setConversationTitle(title);
      setRenameTarget(null);
      toast.success("Conversation renamed");
    } catch {
      toast.error("Could not rename conversation", { description: "Try again." });
    } finally {
      setRenamePending(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setDeletePending(true);
    try {
      const result = await deleteConversationAction({ conversationId: deleteTarget.id });
      if (!result.ok) {
        toast.error("Could not delete conversation", { description: result.error });
        return;
      }
      setConversations((current) => current.filter((item) => item.id !== deleteTarget.id));
      if (activeId === deleteTarget.id) resetConversation();
      setDeleteTarget(null);
      toast.success("Conversation deleted");
    } catch {
      toast.error("Could not delete conversation", { description: "Try again." });
    } finally {
      setDeletePending(false);
    }
  };

  const emptyState = messages.length === 0 && !sending && !loadingConversation;

  return (
    <div className="border-border bg-card shadow-card flex h-[calc(100dvh-12.5rem)] min-h-[360px] flex-col overflow-hidden rounded-2xl border lg:h-[calc(100dvh-7.5rem)] lg:min-h-[620px]">
      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        <aside
          className="border-border bg-sidebar/60 flex shrink-0 flex-col border-b lg:w-64 lg:border-r lg:border-b-0"
          aria-label="Conversation history"
        >
          <div className="flex items-center justify-between gap-2 px-4 py-3">
            <h2 className="flex items-center gap-2 text-sm font-semibold">
              <MessageSquare className="text-muted-foreground size-4" aria-hidden />
              Conversations
            </h2>
            <div className="flex items-center gap-1">
              <Button
                variant="ghost"
                size="icon-sm"
                className="size-10 lg:hidden lg:size-8"
                onClick={() => setHistoryOpen((open) => !open)}
                aria-expanded={historyOpen}
                aria-label="Toggle conversation history"
              >
                <History />
              </Button>
              <Button
                variant="outline"
                size="icon-sm"
                className="size-10 lg:size-8"
                onClick={resetConversation}
                aria-label="New conversation"
              >
                <Plus />
              </Button>
            </div>
          </div>

          <div
            className={`max-h-48 min-h-0 flex-1 overflow-y-auto px-3 pb-3 lg:max-h-none ${
              historyOpen ? "block" : "hidden lg:block"
            }`}
          >
            {conversations.length === 0 ? (
              <div className="border-border rounded-xl border border-dashed p-3 text-center">
                <p className="text-xs font-medium">No conversations yet</p>
                <p className="text-muted-foreground mt-1 text-xs leading-relaxed">
                  Ask a question to start your first conversation.
                </p>
              </div>
            ) : (
              <ul className="flex flex-col gap-1">
                {conversations.map((conversation) => (
                  <li key={conversation.id}>
                    <div
                      className={`group flex items-center gap-1 rounded-lg ${
                        conversation.id === activeId ? "bg-accent" : "hover:bg-accent/60"
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => void handleSelectConversation(conversation)}
                        className="min-w-0 flex-1 cursor-pointer px-2.5 py-2 text-left text-xs leading-snug"
                        aria-current={conversation.id === activeId ? "true" : undefined}
                      >
                        <span className="line-clamp-2 font-medium">{conversation.title}</span>
                      </button>
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            aria-label={`Actions for ${conversation.title}`}
                          >
                            <MoreHorizontal />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuItem
                            onSelect={() => {
                              setRenameTarget(conversation);
                              setRenameValue(conversation.title);
                            }}
                          >
                            <Pencil />
                            Rename
                          </DropdownMenuItem>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem
                            variant="destructive"
                            onSelect={() => setDeleteTarget(conversation)}
                          >
                            <Trash2 />
                            Delete
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </aside>

        <section className="flex min-h-0 flex-1 flex-col" aria-label="Ask MindVault conversation">
          <div className="border-border flex flex-col gap-2 border-b px-4 py-3 sm:px-6">
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2">
                <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-indigo-500 to-violet-600 text-white">
                  <Sparkles className="size-3.5" aria-hidden />
                </span>
                <h1 className="truncate text-sm font-semibold">
                  {conversationTitle ?? "Ask MindVault"}
                </h1>
                <Badge variant="violet">RAG</Badge>
              </div>
              {sending && (
                <Button variant="outline" size="sm" onClick={stopGeneration}>
                  <Square />
                  Stop
                </Button>
              )}
            </div>

            <div className="text-muted-foreground flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px]">
              {providerInfo.activeProvider ? (
                <>
                  <span className="text-foreground font-medium">
                    Active provider: {providerInfo.activeProviderDisplayName}
                  </span>
                  <span>Answer model: {providerInfo.answerModelDisplayName ?? "—"}</span>
                  <span>Embedding model: {providerInfo.embeddingModelDisplayName ?? "—"}</span>
                </>
              ) : (
                <span>No active AI provider selected.</span>
              )}
              <a href="/settings" className="text-primary font-medium hover:underline">
                {configured ? "AI settings" : "Configure AI provider"}
              </a>
            </div>

            {!configured && (
              <div
                role="status"
                className="flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 p-2.5 text-xs leading-relaxed text-amber-800 dark:text-amber-200"
              >
                <CircleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                <span>
                  {providerInfo.activeProvider
                    ? "The active provider is not ready. Save an API key and make sure server encryption is configured in Settings → AI Providers."
                    : "Select an AI provider in Settings → AI Providers to use Ask MindVault. Your library and keyword search keep working without one."}
                </span>
              </div>
            )}

            {configured && !providerInfo.semanticAvailable && (
              <p className="text-muted-foreground text-[11px] leading-relaxed">
                {providerInfo.availabilityMessage}
              </p>
            )}
          </div>

          <div
            ref={scrollRef}
            className="min-h-0 flex-1 overflow-y-auto px-4 py-6 sm:px-6"
            aria-live="polite"
            aria-busy={sending}
          >
            {loadingConversation ? (
              <div className="mx-auto flex max-w-2xl flex-col items-center justify-center gap-2 py-12 text-center">
                <Loader2 className="text-muted-foreground size-5 animate-spin" aria-hidden />
                <p className="text-muted-foreground text-sm">Loading conversation…</p>
              </div>
            ) : emptyState ? (
              <div className="mx-auto flex max-w-2xl flex-col items-center py-2 text-center sm:py-6">
                <span className="flex size-12 items-center justify-center rounded-2xl bg-gradient-to-br from-indigo-500 to-violet-600 text-white shadow-[0_8px_24px_-8px_rgb(99_102_241/0.7)]">
                  <Sparkles className="size-6" aria-hidden />
                </span>
                <h2 className="font-display mt-5 text-3xl tracking-tight sm:text-[2.1rem]">
                  Ask your library anything
                </h2>
                <p className="text-muted-foreground mt-2 max-w-md text-sm leading-relaxed">
                  MindVault finds relevant saved resources, then answers with citations. It reads
                  the metadata you saved, not the full pages or videos.
                </p>

                <div className="mt-7 grid w-full grid-cols-1 gap-3 text-left sm:grid-cols-2">
                  {ASK_SUGGESTIONS.map((question) => (
                    <button
                      key={question}
                      type="button"
                      onClick={() => void sendQuestion(question)}
                      disabled={!configured || loadingConversation}
                      className="group border-border bg-background/60 hover:border-primary/40 hover:shadow-pop focus-visible:ring-ring flex cursor-pointer items-start gap-3 rounded-xl border p-3.5 text-left text-sm leading-snug transition-[border-color,box-shadow,transform] outline-none hover:-translate-y-0.5 focus-visible:ring-2 disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:translate-y-0"
                    >
                      <Sparkles className="text-primary mt-0.5 size-4 shrink-0" aria-hidden />
                      <span className="flex-1">{question}</span>
                    </button>
                  ))}
                </div>
                <p className="text-muted-foreground mt-4 text-xs">
                  Suggested questions are examples. Answers use only your saved resources.
                </p>
              </div>
            ) : (
              <div className="mx-auto flex max-w-2xl flex-col gap-4">
                {messages.map((message) => (
                  <MessageBubble key={message.id} message={message} />
                ))}

                {sending && (
                  <div className="flex items-start gap-3">
                    <span className="bg-accent text-accent-foreground mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg">
                      <Bot className="size-4" aria-hidden />
                    </span>
                    <div className="border-border bg-background/60 flex items-center gap-2 rounded-2xl rounded-tl-md border px-4 py-3 text-sm">
                      <Loader2 className="size-4 animate-spin" aria-hidden />
                      <span className="text-muted-foreground">
                        Searching your library and writing a grounded answer…
                      </span>
                    </div>
                  </div>
                )}

                {notice && !sending && (
                  <p className="border-border bg-muted/30 text-muted-foreground flex items-start gap-2 rounded-lg border p-3 text-xs leading-relaxed">
                    <CircleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                    <span>{notice}</span>
                  </p>
                )}

                {error && !sending && (
                  <div
                    role="alert"
                    className="border-destructive/30 bg-destructive/5 flex flex-col gap-2 rounded-xl border p-3 text-sm"
                  >
                    <p className="text-destructive flex items-center gap-1.5 font-medium">
                      <CircleAlert className="size-4" aria-hidden />
                      {error.message}
                    </p>
                    <div className="flex flex-wrap gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => void sendQuestion(error.question)}
                        disabled={!configured || loadingConversation}
                      >
                        <RotateCcw />
                        Retry
                      </Button>
                      <Button asChild size="sm" variant="ghost">
                        <a href="/settings">AI settings</a>
                      </Button>
                    </div>
                  </div>
                )}

                {activeConversation && messages.length > 0 && (
                  <p className="text-muted-foreground text-right text-[11px]">
                    <a
                      href="/search"
                      className="hover:text-foreground inline-flex items-center gap-1"
                    >
                      Search these resources
                      <ArrowUpRight className="size-3" aria-hidden />
                    </a>
                  </p>
                )}
              </div>
            )}
          </div>

          <div className="border-border bg-background/40 border-t px-4 py-3.5 sm:px-6">
            <form
              onSubmit={(event) => {
                event.preventDefault();
                void sendQuestion(input);
              }}
              className="mx-auto flex max-w-2xl items-end gap-2"
            >
              <label htmlFor="ask-input" className="sr-only">
                Ask a question about your library
              </label>
              <textarea
                id="ask-input"
                ref={textareaRef}
                value={input}
                onChange={(event) => setInput(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.shiftKey) {
                    event.preventDefault();
                    void sendQuestion(input);
                  }
                }}
                placeholder={
                  configured
                    ? "Ask about your saved resources…"
                    : "Configure an AI provider to ask questions"
                }
                rows={1}
                maxLength={ASK_QUESTION_MAX_LENGTH}
                autoComplete="off"
                disabled={!configured || sending || loadingConversation}
                className="border-border bg-background focus-visible:border-ring focus-visible:ring-ring/40 max-h-40 min-h-11 w-full resize-none rounded-xl border px-3 py-2.5 text-sm leading-relaxed outline-none focus-visible:ring-2 disabled:cursor-not-allowed disabled:opacity-60"
              />
              {sending ? (
                <Button
                  type="button"
                  size="icon"
                  variant="outline"
                  className="size-11 shrink-0 rounded-xl"
                  onClick={stopGeneration}
                  aria-label="Stop generating"
                >
                  <Square />
                </Button>
              ) : (
                <Button
                  type="submit"
                  size="icon"
                  className="size-11 shrink-0 rounded-xl"
                  aria-label="Send question"
                  disabled={!configured || !input.trim() || loadingConversation}
                >
                  <Send />
                </Button>
              )}
            </form>
            <p className="text-muted-foreground mx-auto mt-2 flex max-w-2xl items-center gap-1.5 text-[11px]">
              <CornerDownLeft className="size-3" aria-hidden />
              Enter sends. Shift + Enter adds a line. Answers can be wrong; check the cited
              resources.
            </p>
          </div>
        </section>
      </div>

      <Dialog open={renameTarget !== null} onOpenChange={(open) => !open && setRenameTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Rename conversation</DialogTitle>
            <DialogDescription>Choose a short title for this conversation.</DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="ask-rename">Title</Label>
            <Input
              id="ask-rename"
              value={renameValue}
              maxLength={120}
              onChange={(event) => setRenameValue(event.target.value)}
              autoComplete="off"
            />
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setRenameTarget(null)}
              disabled={renamePending}
            >
              Cancel
            </Button>
            <Button
              onClick={() => void handleRename()}
              disabled={renamePending || !renameValue.trim()}
            >
              {renamePending ? "Saving…" : "Save"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={deleteTarget !== null}
        onOpenChange={(open) => !open && !deletePending && setDeleteTarget(null)}
        title="Delete conversation?"
        description="This permanently deletes the conversation and its messages. Saved resources are not affected."
        confirmLabel="Delete"
        destructive
        pending={deletePending}
        onConfirm={handleDelete}
      />
    </div>
  );
}
