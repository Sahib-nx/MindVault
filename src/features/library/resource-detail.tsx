"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Archive,
  ArchiveRestore,
  ArrowLeft,
  ExternalLink,
  FolderKanban,
  Loader2,
  Pencil,
  RefreshCw,
  Sparkles,
  Star,
  Tag,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";

import { PlatformBadge, StatusBadge, TypeBadge } from "@/components/shared/resource-badges";
import { ResourceThumbnail } from "@/components/shared/resource-thumbnail";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import {
  archiveResourceAction,
  deleteResourceAction,
  restoreResourceAction,
  retryResourceEnrichmentAction,
  toggleFavoriteAction,
} from "@/features/library/actions";
import { useLibrary } from "@/features/library/library-provider";
import { ResourceEditDialog } from "@/features/library/resource-edit-dialog";
import { resourceTypeMeta } from "@/lib/resource-meta";
import { getHostname, formatDate } from "@/lib/utils";
import type { EnrichmentStatus, ExtractionStatus, Resource } from "@/types";

const ENRICHMENT_STATUS_LABELS: Record<EnrichmentStatus, string> = {
  not_requested: "Not requested",
  waiting_for_ai: "Waiting for AI",
  queued: "Queued",
  processing: "Organizing",
  ready: "Ready",
  failed: "Needs retry",
};

const EXTRACTION_STATUS_LABELS: Record<ExtractionStatus, string> = {
  not_requested: "Not requested",
  pending: "Pending",
  processing: "Reading page",
  ready: "Ready",
  failed: "Unavailable",
  skipped: "Skipped by policy",
};

const ENRICHMENT_ERROR_MESSAGES: Record<string, string> = {
  provider_missing: "Choose an AI provider in Settings to enable AI organization.",
  credential_missing: "Add an API key for your active AI provider in Settings.",
  stale_lock: "A previous AI run timed out. Retry to organize this resource.",
  provider_changed: "Your active AI provider changed before this run finished. Retry to use it.",
  content_changed:
    "This resource changed while AI was working on it. Retry to use the latest details.",
  resource_missing: "This resource is no longer in your library.",
  malformed_response: "The AI response could not be read safely. Retry to try again.",
  timeout: "The AI provider took too long to respond. Retry to try again.",
  network_error: "Could not reach the AI provider. Check your connection and retry.",
  rate_limited: "The AI provider rate-limited this request. Wait a moment and retry.",
};

function enrichmentErrorMessage(code: string | null): string {
  if (!code) return "AI organization could not finish. The resource is saved and you can retry.";
  return (
    ENRICHMENT_ERROR_MESSAGES[code] ??
    "AI organization could not finish. The resource is saved and you can retry."
  );
}

export function ResourceDetail({ resource }: { resource: Resource }) {
  const router = useRouter();
  const { getCollection } = useLibrary();
  const [editOpen, setEditOpen] = React.useState(false);
  const [deleteOpen, setDeleteOpen] = React.useState(false);
  const [pending, startTransition] = React.useTransition();

  const isArchived = resource.status === "archived";
  const collections = resource.collectionIds
    .map((id) => getCollection(id))
    .filter((collection): collection is NonNullable<typeof collection> => Boolean(collection));

  const isWorking =
    resource.enrichmentStatus === "queued" ||
    resource.enrichmentStatus === "processing" ||
    resource.extractionStatus === "pending" ||
    resource.extractionStatus === "processing";

  // While background work is queued or running, refresh the server component
  // every few seconds so status and AI summary appear without a manual reload.
  // Polling is bounded so an idle worker never causes endless refreshes.
  React.useEffect(() => {
    if (!isWorking) return;
    const deadline = Date.now() + 60_000;
    const timer = window.setInterval(() => {
      if (Date.now() >= deadline) {
        window.clearInterval(timer);
        return;
      }
      router.refresh();
    }, 4_000);
    return () => window.clearInterval(timer);
  }, [isWorking, router]);

  const retryEnrichment = () => {
    startTransition(async () => {
      try {
        const result = await retryResourceEnrichmentAction(resource.id);
        if (result.ok && result.data) {
          if (result.data.status === "waiting_for_ai") {
            toast.message("AI is not configured yet", {
              description: "Add an API key for your active AI provider in Settings, then retry.",
            });
          } else {
            toast.success("AI organization queued", {
              description: "MindVault will update this resource in the background.",
            });
          }
          router.refresh();
        } else {
          toast.error(result.error ?? "Could not queue AI organization. Try again.");
        }
      } catch {
        toast.error("Could not queue AI organization. Check your connection and try again.");
      }
    });
  };

  const showAiCard = resource.enrichmentStatus !== "not_requested" || Boolean(resource.aiSummary);

  const run = (
    action: () => Promise<{ ok: boolean; error?: string }>,
    successTitle: string,
    successDescription?: string,
  ) => {
    startTransition(async () => {
      try {
        const result = await action();
        if (result.ok) {
          toast.success(
            successTitle,
            successDescription ? { description: successDescription } : undefined,
          );
          router.refresh();
        } else {
          toast.error(result.error ?? "Something went wrong. Try again.");
        }
      } catch {
        toast.error("Could not update the resource. Check your connection and try again.");
      }
    });
  };

  const confirmDelete = () => {
    startTransition(async () => {
      try {
        const result = await deleteResourceAction(resource.id);
        if (result.ok) {
          setDeleteOpen(false);
          toast.success("Resource deleted", { description: resource.title });
          router.push("/resources");
          router.refresh();
        } else {
          toast.error(result.error ?? "Could not delete the resource.");
        }
      } catch {
        toast.error("Could not delete the resource. Check your connection and try again.");
      }
    });
  };

  return (
    <div className="flex flex-col gap-6">
      <Button variant="ghost" size="sm" asChild className="w-fit">
        <Link href="/resources">
          <ArrowLeft />
          All resources
        </Link>
      </Button>

      <div className="border-border bg-card shadow-card flex flex-col gap-5 rounded-2xl border p-4 sm:p-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between sm:gap-5">
          <div className="flex min-w-0 flex-col gap-3">
            <div className="flex flex-wrap items-center gap-1.5">
              <PlatformBadge platform={resource.platform} />
              <TypeBadge type={resource.type} />
              <StatusBadge status={resource.status} />
              {resource.favorite && (
                <Badge variant="warning" className="gap-1">
                  <Star className="fill-amber-400 text-amber-400" aria-hidden />
                  Favorite
                </Badge>
              )}
            </div>
            <h2 className="text-xl leading-tight font-semibold tracking-tight break-words sm:text-[1.75rem]">
              {resource.title}
            </h2>
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <a
                href={resource.url}
                target="_blank"
                rel="noreferrer noopener"
                className="text-primary focus-visible:ring-ring max-w-full truncate rounded-sm text-sm outline-none hover:underline focus-visible:ring-2"
                title={resource.url}
              >
                {resource.url}
              </a>
            </div>
          </div>

          <div className="flex flex-wrap gap-2 sm:shrink-0">
            <Button asChild className="flex-1 sm:flex-none">
              <a href={resource.url} target="_blank" rel="noreferrer noopener">
                <ExternalLink />
                Open original
              </a>
            </Button>
            <Button
              variant="outline"
              className="flex-1 sm:flex-none"
              onClick={() => setEditOpen(true)}
              disabled={pending}
            >
              <Pencil />
              Edit
            </Button>
          </div>
        </div>

        <div className="border-border flex flex-wrap gap-2 border-t pt-4">
          <Button
            variant="outline"
            size="sm"
            disabled={pending}
            onClick={() =>
              run(
                () => toggleFavoriteAction({ id: resource.id, favorite: !resource.favorite }),
                resource.favorite ? "Removed from favorites" : "Added to favorites",
              )
            }
          >
            <Star className={resource.favorite ? "fill-amber-400 text-amber-400" : undefined} />
            {resource.favorite ? "Remove favorite" : "Add to favorites"}
          </Button>
          {isArchived ? (
            <Button
              variant="outline"
              size="sm"
              disabled={pending}
              onClick={() =>
                run(
                  () => restoreResourceAction(resource.id),
                  "Restored from Archive",
                  "The resource is now marked as unread.",
                )
              }
            >
              <ArchiveRestore />
              Restore from archive
            </Button>
          ) : (
            <Button
              variant="outline"
              size="sm"
              disabled={pending}
              onClick={() =>
                run(() => archiveResourceAction(resource.id), "Moved to Archive", resource.title)
              }
            >
              <Archive />
              Archive
            </Button>
          )}
          <Button
            variant="outline"
            size="sm"
            className="text-destructive hover:text-destructive"
            disabled={pending}
            onClick={() => setDeleteOpen(true)}
          >
            <Trash2 />
            Delete
          </Button>
        </div>
      </div>

      {showAiCard && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Sparkles className="text-primary size-4" aria-hidden />
              AI organization
              <Badge
                variant={
                  resource.enrichmentStatus === "failed"
                    ? "outline"
                    : resource.enrichmentStatus === "waiting_for_ai"
                      ? "warning"
                      : resource.enrichmentStatus === "ready"
                        ? "success"
                        : "secondary"
                }
                className="ml-auto font-normal"
              >
                {ENRICHMENT_STATUS_LABELS[resource.enrichmentStatus]}
              </Badge>
            </CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            {resource.aiSummary ? (
              <div className="flex flex-col gap-1.5">
                <p className="text-sm leading-relaxed whitespace-pre-line">{resource.aiSummary}</p>
                <p className="text-muted-foreground text-xs">
                  AI summary generated from the link and safely extracted page metadata. Fields you
                  edit yourself are preserved.
                </p>
              </div>
            ) : null}

            {(resource.enrichmentStatus === "queued" ||
              resource.enrichmentStatus === "processing" ||
              resource.extractionStatus === "pending" ||
              resource.extractionStatus === "processing") && (
              <p role="status" aria-live="polite" className="flex items-start gap-2 text-sm">
                <Loader2 className="text-primary mt-0.5 size-4 shrink-0 animate-spin" aria-hidden />
                <span>
                  {resource.extractionStatus === "pending" ||
                  resource.extractionStatus === "processing"
                    ? "Reading safe page metadata, then organizing this resource with AI in the background."
                    : resource.enrichmentStatus === "processing"
                      ? "Organizing this resource with AI in the background. This page updates automatically."
                      : "Queued for background AI organization. This page updates automatically."}
                </span>
              </p>
            )}

            {resource.enrichmentStatus === "waiting_for_ai" && (
              <div role="status" className="flex flex-col gap-2 text-sm">
                <p>{enrichmentErrorMessage(resource.enrichmentErrorCode)}</p>
                <p className="text-muted-foreground">
                  This resource is saved and searchable. AI organization starts automatically once
                  an AI provider key is available, or you can retry after saving one.
                </p>
                <div className="flex flex-wrap gap-2">
                  <Button variant="outline" size="sm" asChild>
                    <Link href="/settings">Open AI settings</Link>
                  </Button>
                  <Button variant="outline" size="sm" onClick={retryEnrichment} disabled={pending}>
                    {pending ? <Loader2 className="animate-spin" /> : <RefreshCw />}
                    Retry AI organization
                  </Button>
                </div>
              </div>
            )}

            {resource.enrichmentStatus === "failed" && (
              <div role="alert" className="flex flex-col gap-2 text-sm">
                <p>{enrichmentErrorMessage(resource.enrichmentErrorCode)}</p>
                <div className="flex flex-wrap gap-2">
                  <Button variant="outline" size="sm" onClick={retryEnrichment} disabled={pending}>
                    {pending ? <Loader2 className="animate-spin" /> : <RefreshCw />}
                    Retry AI organization
                  </Button>
                  <Button variant="ghost" size="sm" asChild>
                    <Link href="/settings">Open AI settings</Link>
                  </Button>
                </div>
              </div>
            )}

            {resource.extractionStatus === "skipped" && !resource.aiSummary && (
              <p className="text-muted-foreground text-xs">
                Page content was not extracted for this platform. MindVault never bypasses platform
                restrictions or downloads protected media.
              </p>
            )}
          </CardContent>
        </Card>
      )}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>Description</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-5">
            {resource.description ? (
              <p className="text-sm leading-relaxed whitespace-pre-line">{resource.description}</p>
            ) : (
              <p className="text-muted-foreground text-sm">
                No description added yet. Use Edit to write a short note about this resource.
              </p>
            )}
            <div className="border-border bg-muted/40 relative aspect-video w-full max-w-md overflow-hidden rounded-xl border">
              <ResourceThumbnail
                src={resource.thumbnail}
                type={resource.type}
                platform={resource.platform}
                title={resource.title}
                tags={resource.tags}
                seed={resource.id}
                loading="lazy"
              />
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Information</CardTitle>
          </CardHeader>
          <CardContent>
            <dl className="divide-border divide-y text-sm">
              <InfoRow label="Type" value={resourceTypeMeta[resource.type].label} />
              <InfoRow label="Site" value={getHostname(resource.url) ?? "Unknown"} />
              <InfoRow label="Status" value={<StatusBadge status={resource.status} />} />
              <InfoRow label="Favorite" value={resource.favorite ? "Yes" : "No"} />
              <InfoRow label="Saved" value={formatDate(resource.savedAt)} />
              <InfoRow label="Last updated" value={formatDate(resource.updatedAt)} />
              {resource.enrichmentStatus !== "not_requested" && (
                <InfoRow
                  label="AI organization"
                  value={ENRICHMENT_STATUS_LABELS[resource.enrichmentStatus]}
                />
              )}
              {resource.extractionStatus !== "not_requested" && (
                <InfoRow
                  label="Page extraction"
                  value={EXTRACTION_STATUS_LABELS[resource.extractionStatus]}
                />
              )}
            </dl>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <FolderKanban className="text-muted-foreground size-4" aria-hidden />
              Collections
            </CardTitle>
          </CardHeader>
          <CardContent>
            {collections.length > 0 ? (
              <ul className="flex flex-wrap gap-2">
                {collections.map((collection) => (
                  <li key={collection.id}>
                    <Link
                      href={`/collections/${collection.id}`}
                      className="border-border bg-background hover:border-primary/40 hover:bg-accent hover:text-accent-foreground focus-visible:ring-ring inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors focus-visible:ring-2 focus-visible:outline-none"
                    >
                      <FolderKanban className="size-3" aria-hidden />
                      {collection.name}
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-muted-foreground text-sm">
                Not in a collection yet. Use Edit to add it to one or more collections.
              </p>
            )}
          </CardContent>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Tag className="text-muted-foreground size-4" aria-hidden />
              Tags
            </CardTitle>
          </CardHeader>
          <CardContent>
            {resource.tags.length > 0 ? (
              <ul className="flex flex-wrap gap-1.5" aria-label="Tags">
                {resource.tags.map((tag) => (
                  <li key={tag}>
                    <Badge variant="secondary" className="font-normal">
                      #{tag}
                    </Badge>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-muted-foreground text-sm">
                No tags yet. Use Edit to add tags for search and filtering.
              </p>
            )}
          </CardContent>
        </Card>
      </div>

      <ResourceEditDialog resource={resource} open={editOpen} onOpenChange={setEditOpen} />

      <ConfirmDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        title="Delete this resource?"
        description={`"${resource.title}" will be removed from your library, including its collection and tag links. This cannot be undone.`}
        confirmLabel="Delete resource"
        destructive
        pending={pending}
        onConfirm={confirmDelete}
      />
    </div>
  );
}

function InfoRow({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3 py-2.5">
      <dt className="text-muted-foreground shrink-0 text-xs font-medium tracking-wide uppercase">
        {label}
      </dt>
      <dd className="min-w-0 text-right text-sm break-words">{value}</dd>
    </div>
  );
}
