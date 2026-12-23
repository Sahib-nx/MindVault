"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Archive,
  ArchiveRestore,
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
  Eye,
  FolderKanban,
  MoreHorizontal,
  PlayCircle,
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
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import {
  archiveResourceAction,
  deleteResourceAction,
  restoreResourceAction,
  setResourceStatusAction,
  toggleFavoriteAction,
} from "@/features/library/actions";
import { useLibraryData } from "@/features/library/library-provider";
import { cn, formatDate, formatRelativeDate } from "@/lib/utils";
import type { Collection, Resource } from "@/types";

interface ResourceCardProps {
  resource: Resource;
  /** "grid" is a vertical card; "list" is a horizontal row. */
  variant?: "grid" | "list";
  /** True only for above-the-fold cards that should load thumbnails eagerly. */
  priority?: boolean;
  className?: string;
}

async function copyToClipboard(value: string) {
  try {
    await navigator.clipboard.writeText(value);
    return true;
  } catch {
    return false;
  }
}

function FavoriteButton({
  resource,
  className,
  overlay = false,
}: {
  resource: Resource;
  className?: string;
  overlay?: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = React.useTransition();
  const label = resource.favorite ? "Remove from favorites" : "Add to favorites";

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-label={label}
          aria-pressed={resource.favorite}
          disabled={pending}
          onClick={() => {
            startTransition(async () => {
              try {
                const result = await toggleFavoriteAction({
                  id: resource.id,
                  favorite: !resource.favorite,
                });
                if (result.ok) {
                  toast.success(
                    resource.favorite ? "Removed from favorites" : "Added to favorites",
                    {
                      description: resource.title,
                    },
                  );
                  router.refresh();
                } else {
                  toast.error(result.error ?? "Could not update favorites.");
                }
              } catch {
                toast.error("Could not update favorites. Check your connection and try again.");
              }
            });
          }}
          className={cn(
            "focus-visible:ring-ring inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-full transition-colors outline-none focus-visible:ring-2 disabled:cursor-wait disabled:opacity-60",
            overlay
              ? "bg-black/45 text-white backdrop-blur-sm hover:bg-black/65"
              : "text-muted-foreground hover:bg-accent hover:text-foreground",
            className,
          )}
        >
          <Star
            className={cn(
              "size-4 transition-transform",
              resource.favorite && "scale-105 fill-amber-400 text-amber-400",
            )}
            aria-hidden
          />
        </button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

function ResourceMenu({ resource }: { resource: Resource }) {
  const router = useRouter();
  const [pending, startTransition] = React.useTransition();
  const [deleteOpen, setDeleteOpen] = React.useState(false);
  const isArchived = resource.status === "archived";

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

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={`More actions for ${resource.title}`}
            className="shrink-0"
            disabled={pending}
          >
            <MoreHorizontal />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-56">
          <DropdownMenuLabel>Resource actions</DropdownMenuLabel>
          <DropdownMenuSeparator />
          <DropdownMenuItem asChild>
            <Link href={`/resources/${resource.id}`}>
              <Eye />
              View details
            </Link>
          </DropdownMenuItem>
          <DropdownMenuItem asChild>
            <a href={resource.url} target="_blank" rel="noreferrer noopener">
              <ExternalLink />
              Open original
            </a>
          </DropdownMenuItem>
          <DropdownMenuItem
            onSelect={async () => {
              const ok = await copyToClipboard(resource.url);
              if (ok) {
                toast.success("Link copied to clipboard");
              } else {
                toast.error("Could not copy the link", {
                  description: "Your browser blocked clipboard access.",
                });
              }
            }}
          >
            <Copy />
            Copy link
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={pending}
            onSelect={() =>
              run(
                () => toggleFavoriteAction({ id: resource.id, favorite: !resource.favorite }),
                resource.favorite ? "Removed from favorites" : "Added to favorites",
              )
            }
          >
            <Star />
            {resource.favorite ? "Remove from favorites" : "Add to favorites"}
          </DropdownMenuItem>

          {!isArchived && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuLabel>Status</DropdownMenuLabel>
              <DropdownMenuItem
                disabled={pending || resource.status === "unread"}
                onSelect={() =>
                  run(
                    () => setResourceStatusAction({ id: resource.id, status: "unread" }),
                    "Marked as unread",
                  )
                }
              >
                <Clock />
                Unread
              </DropdownMenuItem>
              <DropdownMenuItem
                disabled={pending || resource.status === "learning"}
                onSelect={() =>
                  run(
                    () => setResourceStatusAction({ id: resource.id, status: "learning" }),
                    "Moved to Currently Learning",
                  )
                }
              >
                <PlayCircle />
                In progress
              </DropdownMenuItem>
              <DropdownMenuItem
                disabled={pending || resource.status === "completed"}
                onSelect={() =>
                  run(
                    () => setResourceStatusAction({ id: resource.id, status: "completed" }),
                    "Marked as completed",
                  )
                }
              >
                <CheckCircle2 />
                Completed
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                disabled={pending}
                onSelect={() =>
                  run(() => archiveResourceAction(resource.id), "Moved to Archive", resource.title)
                }
              >
                <Archive />
                Archive
              </DropdownMenuItem>
            </>
          )}

          {isArchived && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                disabled={pending}
                onSelect={() =>
                  run(
                    () => restoreResourceAction(resource.id),
                    "Restored from Archive",
                    "The resource is now marked as unread.",
                  )
                }
              >
                <ArchiveRestore />
                Restore from archive
              </DropdownMenuItem>
            </>
          )}

          <DropdownMenuSeparator />
          <DropdownMenuItem
            variant="destructive"
            disabled={pending}
            onSelect={() => setDeleteOpen(true)}
          >
            <Trash2 />
            Delete permanently
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <ConfirmDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        title="Delete this resource?"
        description={`"${resource.title}" will be removed from your library. This cannot be undone.`}
        confirmLabel="Delete resource"
        destructive
        pending={pending}
        onConfirm={() => {
          startTransition(async () => {
            try {
              const result = await deleteResourceAction(resource.id);
              if (result.ok) {
                setDeleteOpen(false);
                toast.success("Resource deleted", { description: resource.title });
                router.refresh();
              } else {
                toast.error(result.error ?? "Could not delete the resource.");
              }
            } catch {
              toast.error("Could not delete the resource. Check your connection and try again.");
            }
          });
        }}
      />
    </>
  );
}

function CollectionLabel({
  collection,
  extraCount,
}: {
  collection: Collection | undefined;
  extraCount: number;
}) {
  if (!collection) return <span className="text-muted-foreground/80 text-xs">No collection</span>;
  return (
    <Link
      href={`/collections/${collection.id}`}
      className="text-muted-foreground hover:bg-accent hover:text-accent-foreground focus-visible:ring-ring inline-flex max-w-[60%] items-center gap-1.5 rounded-md px-1.5 py-0.5 text-xs transition-colors focus-visible:ring-2 focus-visible:outline-none"
      title={
        extraCount > 0
          ? `${collection.name} and ${extraCount} more`
          : `Open collection: ${collection.name}`
      }
    >
      <FolderKanban className="size-3.5 shrink-0" aria-hidden />
      <span className="truncate">
        {collection.name}
        {extraCount > 0 ? ` +${extraCount}` : ""}
      </span>
    </Link>
  );
}

function CardDescriptionText({
  description,
  aiSummary,
  className,
}: {
  description: string;
  aiSummary: string | null;
  className?: string;
}) {
  const userText = description.trim();
  if (userText) {
    return (
      <p className={cn("text-muted-foreground line-clamp-2 text-sm leading-relaxed", className)}>
        {userText}
      </p>
    );
  }
  const summaryText = aiSummary?.trim();
  if (summaryText) {
    return (
      <p className={cn("text-muted-foreground line-clamp-2 text-sm leading-relaxed", className)}>
        <Sparkles className="text-primary mr-1 inline size-3.5 align-text-bottom" aria-hidden />
        <span className="sr-only">AI summary: </span>
        {summaryText}
      </p>
    );
  }
  return (
    <p className={cn("text-muted-foreground/80 line-clamp-2 text-sm leading-relaxed", className)}>
      No description added yet.
    </p>
  );
}

export const ResourceCard = React.memo(function ResourceCard({
  resource,
  variant = "grid",
  priority = false,
  className,
}: ResourceCardProps) {
  const { getCollection } = useLibraryData();
  const primaryCollection = getCollection(resource.collectionIds[0] ?? resource.collectionId);
  const extraCollections = Math.max(0, resource.collectionIds.length - 1);
  const savedLabel = formatRelativeDate(resource.savedAt);
  const savedFull = formatDate(resource.savedAt);

  if (variant === "list") {
    return (
      <article
        className={cn(
          "group border-border bg-card text-card-foreground shadow-card hover:border-primary/35 hover:shadow-pop flex flex-col gap-4 rounded-xl border p-3.5 transition-[border-color,box-shadow] outline-none sm:flex-row sm:items-stretch",
          className,
        )}
      >
        <Link
          href={`/resources/${resource.id}`}
          className="bg-muted focus-visible:ring-ring relative aspect-video w-full shrink-0 overflow-hidden rounded-lg outline-none focus-visible:ring-2 sm:aspect-auto sm:h-auto sm:w-48"
          aria-label={`Open details for ${resource.title}`}
        >
          <ResourceThumbnail
            src={resource.thumbnail}
            type={resource.type}
            platform={resource.platform}
            title={resource.title}
            tags={resource.tags}
            seed={resource.id}
            priority={priority}
            compact
            imageClassName="transition-transform duration-300 group-hover:scale-[1.03]"
          />
          <div className="absolute top-2 left-2">
            <PlatformBadge platform={resource.platform} compact />
          </div>
        </Link>

        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <PlatformBadge platform={resource.platform} />
            <TypeBadge type={resource.type} />
            <StatusBadge status={resource.status} />
          </div>

          <h3 className="line-clamp-2 text-[15px] leading-snug font-semibold tracking-tight">
            <Link
              href={`/resources/${resource.id}`}
              className="hover:text-primary focus-visible:ring-ring rounded-sm outline-none focus-visible:ring-2"
            >
              {resource.title}
            </Link>
          </h3>
          <CardDescriptionText description={resource.description} aiSummary={resource.aiSummary} />

          <ResourceMeta
            resource={resource}
            collection={primaryCollection}
            extraCollections={extraCollections}
            savedLabel={savedLabel}
            savedFull={savedFull}
          />
        </div>

        <div className="flex items-center gap-1 sm:flex-col sm:items-end sm:justify-between">
          <div className="flex items-center gap-1">
            <FavoriteButton resource={resource} />
            <ResourceMenu resource={resource} />
          </div>
        </div>
      </article>
    );
  }

  // Grid variant
  return (
    <article
      className={cn(
        "group border-border bg-card text-card-foreground shadow-card hover:border-primary/35 hover:shadow-pop flex h-full flex-col overflow-hidden rounded-xl border transition-[border-color,box-shadow,transform] duration-200 hover:-translate-y-0.5",
        className,
      )}
    >
      <Link
        href={`/resources/${resource.id}`}
        className="bg-muted focus-visible:ring-ring relative block aspect-[16/9] w-full overflow-hidden outline-none focus-visible:ring-2 focus-visible:ring-inset"
        aria-label={`Open details for ${resource.title}`}
      >
        <ResourceThumbnail
          src={resource.thumbnail}
          type={resource.type}
          platform={resource.platform}
          title={resource.title}
          tags={resource.tags}
          seed={resource.id}
          priority={priority}
          imageClassName="transition-transform duration-300 group-hover:scale-[1.03]"
        />
        <div className="absolute top-2.5 left-2.5">
          <PlatformBadge
            platform={resource.platform}
            className="bg-black/45 text-white ring-white/15"
          />
        </div>
        <div className="absolute bottom-2.5 left-2.5">
          <TypeBadge type={resource.type} className="border-white/15 bg-black/45 text-white" />
        </div>
      </Link>

      <div className="flex flex-1 flex-col gap-2 p-4">
        <div className="flex items-start justify-between gap-2">
          <h3 className="line-clamp-2 min-h-[2.6em] text-[15px] leading-snug font-semibold tracking-tight">
            <Link
              href={`/resources/${resource.id}`}
              className="hover:text-primary focus-visible:ring-ring rounded-sm outline-none focus-visible:ring-2"
            >
              {resource.title}
            </Link>
          </h3>
          <div className="flex shrink-0 items-center gap-0.5">
            <FavoriteButton resource={resource} />
            <ResourceMenu resource={resource} />
          </div>
        </div>

        <CardDescriptionText
          description={resource.description}
          aiSummary={resource.aiSummary}
          className="min-h-[2.7em]"
        />

        <div className="mt-auto flex flex-col gap-2.5 pt-2">
          <ResourceTags tags={resource.tags} />
          <div className="border-border flex items-center justify-between gap-2 border-t pt-3">
            <div className="text-muted-foreground flex min-w-0 items-center gap-1.5 text-xs">
              <Clock className="size-3.5 shrink-0" aria-hidden />
              <time dateTime={resource.savedAt} title={savedFull} className="truncate">
                {savedLabel}
              </time>
            </div>
            <CollectionLabel collection={primaryCollection} extraCount={extraCollections} />
          </div>
        </div>
      </div>
    </article>
  );
});

function ResourceMeta({
  resource,
  collection,
  extraCollections,
  savedLabel,
  savedFull,
}: {
  resource: Resource;
  collection: Collection | undefined;
  extraCollections: number;
  savedLabel: string;
  savedFull: string;
}) {
  return (
    <div className="text-muted-foreground mt-auto flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs">
      <span className="inline-flex items-center gap-1.5">
        <Clock className="size-3.5" aria-hidden />
        <time dateTime={resource.savedAt} title={savedFull}>
          Saved {savedLabel.toLowerCase()}
        </time>
      </span>
      {collection ? (
        <Link
          href={`/collections/${collection.id}`}
          className="hover:bg-accent hover:text-accent-foreground focus-visible:ring-ring inline-flex items-center gap-1.5 rounded-md px-1.5 py-0.5 transition-colors focus-visible:ring-2 focus-visible:outline-none"
        >
          <FolderKanban className="size-3.5" aria-hidden />
          {collection.name}
          {extraCollections > 0 ? ` +${extraCollections}` : ""}
        </Link>
      ) : (
        <span>No collection</span>
      )}
      {resource.tags.length > 0 && (
        <span className="inline-flex min-w-0 items-center gap-1.5">
          <Tag className="size-3.5 shrink-0" aria-hidden />
          <span className="truncate">{resource.tags.map((tag) => `#${tag}`).join(" ")}</span>
        </span>
      )}
    </div>
  );
}

function ResourceTags({ tags }: { tags: string[] }) {
  if (tags.length === 0) return null;
  const shown = tags.slice(0, 3);
  const rest = tags.length - shown.length;
  return (
    <ul className="flex flex-wrap gap-1.5" aria-label="Tags">
      {shown.map((tag) => (
        <li key={tag}>
          <Badge variant="secondary" className="font-normal">
            #{tag}
          </Badge>
        </li>
      ))}
      {rest > 0 && (
        <li>
          <Badge variant="outline">+{rest}</Badge>
        </li>
      )}
    </ul>
  );
}
