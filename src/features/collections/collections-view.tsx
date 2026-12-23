"use client";

import * as React from "react";
import { FolderKanban, FolderPlus } from "lucide-react";

import { CollectionCard } from "@/features/collections/collection-card";
import { PageHeader } from "@/components/shared/page-header";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { useLibrary } from "@/features/library/library-provider";
import type { CollectionWithCount } from "@/features/library/types";

export function CollectionsView({ items }: { items: CollectionWithCount[] }) {
  const { openCreateCollection } = useLibrary();

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Collections"
        description="Group related resources by topic, project or goal. Collections can hold any resource type and can be nested."
        actions={
          <Button onClick={openCreateCollection}>
            <FolderPlus />
            New collection
          </Button>
        }
      />

      {items.length > 0 ? (
        <>
          <p className="text-muted-foreground text-sm">
            {items.length} {items.length === 1 ? "collection" : "collections"}
          </p>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {items.map((item) => (
              <CollectionCard
                key={item.collection.id}
                collection={item.collection}
                resourceCount={item.resourceCount}
              />
            ))}
          </div>
        </>
      ) : (
        <EmptyState
          icon={<FolderKanban />}
          title="No collections yet"
          description="Create your first collection to group related resources together."
          action={
            <Button onClick={openCreateCollection}>
              <FolderPlus />
              New collection
            </Button>
          }
        />
      )}
    </div>
  );
}
