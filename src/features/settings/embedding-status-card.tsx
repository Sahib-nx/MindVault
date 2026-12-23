"use client";

import * as React from "react";
import Link from "next/link";
import { AlertTriangle, Check, Database, Loader2, RefreshCw, Search, Sparkles } from "lucide-react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  processPendingEmbeddingsAction,
  retryFailedEmbeddingsAction,
} from "@/features/search/actions";
import { getSemanticAvailability } from "@/lib/embeddings/readiness";
import type { EmbeddingSettingsSummary } from "@/lib/embeddings/types";

function availabilityVariant(
  code: ReturnType<typeof getSemanticAvailability>["code"],
): "success" | "warning" | "secondary" {
  if (code === "ready") return "success";
  if (code === "credential_missing" || code === "encryption_not_configured") return "secondary";
  return "warning";
}

/**
 * Shows the independent embedding contract and aggregate embedding status for
 * the signed-in user. Never displays vectors, keys or other users' data.
 */
export function EmbeddingStatusCard({
  initialSummary,
}: {
  initialSummary: EmbeddingSettingsSummary;
}) {
  const [summary, setSummary] = React.useState<EmbeddingSettingsSummary>(initialSummary);
  const [pending, setPending] = React.useState<"process" | "retry" | null>(null);

  React.useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setSummary(initialSummary);
  }, [initialSummary]);

  const availability = getSemanticAvailability(summary);
  const { status, config } = summary;
  const providerLabel = summary.activeProviderDisplayName ?? "No provider selected";
  const embeddingModelLabel = summary.embeddingModelDisplayName ?? "No embedding model";
  const hasPendingWork = status.pendingCount > 0 || status.queuedJobs > 0 || status.runningJobs > 0;
  const hasFailures = status.failedCount > 0 || status.failedJobs > 0;

  const handleProcess = async () => {
    setPending("process");
    try {
      const result = await processPendingEmbeddingsAction();
      if (result.data?.summary) setSummary(result.data.summary);
      if (!result.ok) {
        toast.error("Could not process embeddings", {
          description: result.error ?? "Try again in a moment.",
        });
        return;
      }
      const run = result.data?.run;
      toast.success(
        run && run.completed > 0
          ? `Processed ${run.completed} embedding${run.completed === 1 ? "" : "s"}`
          : "Embedding check complete",
        {
          description:
            run && run.claimed === 0
              ? "No queued embedding jobs were ready to run."
              : "Semantic search updates as embeddings finish.",
        },
      );
    } catch {
      toast.error("Could not process embeddings", {
        description: "Check your connection and try again.",
      });
    } finally {
      setPending(null);
    }
  };

  const handleRetry = async () => {
    setPending("retry");
    try {
      const result = await retryFailedEmbeddingsAction();
      if (result.data?.summary) setSummary(result.data.summary);
      if (!result.ok) {
        toast.error("Could not retry embeddings", {
          description: result.error ?? "Try again in a moment.",
        });
        return;
      }
      const requeued = result.data?.requeued ?? 0;
      toast.success(
        requeued > 0
          ? `Re-queued ${requeued} failed embedding${requeued === 1 ? "" : "s"}`
          : "No failed embeddings to retry",
        { description: "Queued jobs are processed in the background." },
      );
    } catch {
      toast.error("Could not retry embeddings", {
        description: "Check your connection and try again.",
      });
    } finally {
      setPending(null);
    }
  };

  return (
    <Card>
      <CardHeader className="flex-row items-start gap-3">
        <span className="bg-accent text-accent-foreground flex size-10 shrink-0 items-center justify-center rounded-xl">
          <Database className="size-5" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <CardTitle className="text-[15px]">Semantic search embeddings</CardTitle>
            <Badge variant={availabilityVariant(availability.code)}>
              {availability.code === "ready" ? (
                <>
                  <Check aria-hidden />
                  Semantic ready
                </>
              ) : availability.code === "embeddings_pending" ? (
                "Preparing embeddings"
              ) : availability.code === "embeddings_failed" ? (
                "Embedding failures"
              ) : (
                "Not ready"
              )}
            </Badge>
          </div>
          <CardDescription className="mt-1.5">
            Semantic search and Ask MindVault use the embedding model of your active AI provider.
            Your encrypted key for that provider is reused securely on the server, and there is no
            separate embedding-provider setting.
          </CardDescription>
        </div>
      </CardHeader>

      <CardContent className="flex flex-col gap-4">
        {!status.storageReady && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs leading-relaxed text-amber-800 dark:text-amber-200"
          >
            <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
            <span>
              Embedding storage is not available yet. Apply the Phase 5 migration (
              <code className="font-mono">20261222012000_phase5_search_embeddings.sql</code>) in
              Supabase to enable semantic and hybrid search. Keyword search continues to work.
            </span>
          </div>
        )}

        <dl className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-4">
          <div>
            <dt className="text-muted-foreground font-medium">Embedding provider</dt>
            <dd className="mt-0.5 font-medium">{providerLabel}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground font-medium">Embedding model</dt>
            <dd className="mt-0.5 font-medium break-all">
              {config ? config.model : embeddingModelLabel}
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground font-medium">Dimensions</dt>
            <dd className="mt-0.5 font-medium">{config?.dimensions ?? 768} · cosine</dd>
          </div>
          <div>
            <dt className="text-muted-foreground font-medium">Embedding version</dt>
            <dd className="mt-0.5 font-medium">v{config?.embeddingVersion ?? 1}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground font-medium">Provider API key</dt>
            <dd className="mt-0.5">
              {summary.credentialConfigured ? "Saved (encrypted)" : "Not configured"}
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground font-medium">Ready embeddings</dt>
            <dd className="mt-0.5">
              {status.readyCount} of {status.totalCount}
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground font-medium">Pending / queued</dt>
            <dd className="mt-0.5">
              {status.pendingCount} pending · {status.queuedJobs} queued
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground font-medium">Failed</dt>
            <dd className="mt-0.5">
              {status.failedCount} resources · {status.failedJobs} jobs
            </dd>
          </div>
        </dl>

        <div className="border-border bg-background/50 text-muted-foreground flex items-start gap-2.5 rounded-lg border p-3 text-xs leading-relaxed">
          <Sparkles className="text-primary mt-0.5 size-3.5 shrink-0" aria-hidden />
          <span>{availability.message}</span>
        </div>

        <p className="text-muted-foreground text-xs leading-relaxed">
          Only stored resource metadata is embedded: title, description, type, platform, link, tag
          names and collection names. MindVault never fetches or scrapes external pages for
          embeddings. Saving a resource queues a durable background job and never waits for the
          provider.
        </p>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void handleProcess()}
            disabled={pending !== null || !availability.canProcess || !hasPendingWork}
          >
            {pending === "process" ? <Loader2 className="animate-spin" /> : <RefreshCw />}
            {pending === "process" ? "Processing…" : "Process pending"}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void handleRetry()}
            disabled={pending !== null || !hasFailures}
          >
            {pending === "retry" ? <Loader2 className="animate-spin" /> : <RefreshCw />}
            {pending === "retry" ? "Retrying…" : "Retry failed"}
          </Button>
          <Button asChild variant="ghost" size="sm">
            <Link href="/search">
              <Search />
              Open search
            </Link>
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
