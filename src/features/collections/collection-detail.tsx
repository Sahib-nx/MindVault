"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, FolderKanban, FolderPlus, Pencil, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";

import { ResourceBrowser } from "@/features/library/resource-browser";
import { CollectionCard } from "@/features/collections/collection-card";
import { EditCollectionDialog } from "@/features/collections/edit-collection-dialog";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { deleteCollectionAction } from "@/features/library/actions";
import { useLibrary } from "@/features/library/library-provider";
import type { CollectionDetailData } from "@/features/library/types";
import { collectionColorMap, collectionIconMap } from "@/lib/resource-meta";
import { cn, formatRelativeDate, pluralize } from "@/lib/utils";

export function CollectionDetail({ detail }: { detail: CollectionDetailData }) {
  const router = useRouter();
  const { collection, children, activeCount, archivedCount, initial } = detail;
  const { collections, getCollection, openSaveDialog } = useLibrary();
  const parent = getCollection(collection.parentId);
  const [editOpen, setEditOpen] = React.useState(false);
  const [deleteOpen, setDeleteOpen] = React.useState(false);
  const [deleting, startDelete] = React.useTransition();

  const Icon = collectionIconMap[collection.icon];
  const color = collectionColorMap[collection.color];

  const baseFilters = React.useMemo(
    () => ({ preset: "all" as const, collectionId: collection.id, sort: "newest" as const }),
    [collection.id],
  );

  const confirmDelete = () => {
    startDelete(async () => {
      try {
        const result = await deleteCollectionAction(collection.id);
        if (result.ok) {
          setDeleteOpen(false);
          toast.success("Collection deleted", {
            description: "Its resources are still in your library.",
          });
          router.push("/collections");
          router.refresh();
        } else {
          toast.error(result.error ?? "Could not delete the collection.");
        }
      } catch {
        toast.error("Could not delete the collection. Check your connection and try again.");
      }
    });
  };

  return (
    <div className="flex flex-col gap-6">
      <Button variant="ghost" size="sm" asChild className="w-fit">
        <Link href="/collections">
          <ArrowLeft />
          All collections
        </Link>
      </Button>

      <div className="border-border bg-card shadow-card relative overflow-hidden rounded-2xl border p-4 sm:p-6">
        <div
          aria-hidden
          className={cn(
            "pointer-events-none absolute inset-x-0 top-0 h-32 bg-gradient-to-b to-transparent opacity-80",
            color.soft,
          )}
        />
        <div className="relative flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="flex items-start gap-4">
            <span
              className={cn(
                "flex size-12 shrink-0 items-center justify-center rounded-xl",
                color.tile,
              )}
            >
              <Icon className="size-6" aria-hidden />
            </span>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-xl font-semibold tracking-tight break-words sm:text-2xl">
                  {collection.name}
                </h2>
                {parent && (
                  <Link
                    href={`/collections/${parent.id}`}
                    className="text-muted-foreground hover:bg-accent hover:text-accent-foreground focus-visible:ring-ring inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs transition-colors focus-visible:ring-2 focus-visible:outline-none"
                  >
                    <FolderKanban className="size-3.5" aria-hidden />
                    Inside {parent.name}
                  </Link>
                )}
              </div>
              <p className="text-muted-foreground mt-1.5 max-w-2xl text-sm leading-relaxed">
                {collection.description || "No description yet."}
              </p>
              <p className="text-muted-foreground mt-3 text-xs">
                {pluralize(activeCount, "resource")}
                {archivedCount > 0 && ` · ${archivedCount} archived`} · Updated{" "}
                {formatRelativeDate(collection.updatedAt).toLowerCase()}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap gap-2 sm:shrink-0">
            <Button onClick={() => openSaveDialog(collection.id)}>
              <Plus />
              Add resource
            </Button>
            <Button variant="outline" onClick={() => setEditOpen(true)}>
              <Pencil />
              Edit
            </Button>
            <Button
              variant="outline"
              onClick={() => setDeleteOpen(true)}
              className="text-destructive hover:text-destructive"
            >
              <Trash2 />
              Delete
            </Button>
          </div>
        </div>
      </div>

      {children.length > 0 && (
        <section className="flex flex-col gap-3" aria-label="Sub-collections">
          <h3 className="text-base font-semibold tracking-tight">Sub-collections</h3>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {children.map((item) => (
              <CollectionCard
                key={item.collection.id}
                collection={item.collection}
                resourceCount={item.resourceCount}
              />
            ))}
          </div>
        </section>
      )}

      <ResourceBrowser
        initial={initial}
        filters={baseFilters}
        fixedCollectionId={collection.id}
        searchPlaceholder={`Search in ${collection.name}…`}
        showCollectionFilter={false}
        showTagFilter
        emptyTitle="This collection is empty"
        emptyDescription="Save a resource and choose this collection, or add existing resources from their detail page."
      />

      {collections.length > 0 && (
        <div className="flex justify-center">
          <Button variant="ghost" size="sm" asChild>
            <Link href="/collections">
              <FolderPlus />
              View all collections
            </Link>
          </Button>
        </div>
      )}

      <EditCollectionDialog collection={collection} open={editOpen} onOpenChange={setEditOpen} />

      <ConfirmDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        title="Delete this collection?"
        description={`"${collection.name}" will be removed. Its resources stay in your library without this collection, and any sub-collections move to the top level.`}
        confirmLabel="Delete collection"
        destructive
        pending={deleting}
        onConfirm={confirmDelete}
      />
    </div>
  );
}
