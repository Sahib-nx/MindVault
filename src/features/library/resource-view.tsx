import * as React from "react";
import {
  Archive,
  BookMarked,
  CircleCheck,
  Clock,
  GraduationCap,
  Library,
  Star,
} from "lucide-react";

import { PageHeader } from "@/components/shared/page-header";
import { SaveResourceButton } from "@/components/shared/save-resource-button";
import { ResourceBrowser } from "@/features/library/resource-browser";
import { listResources, RECENT_PAGE_SIZE } from "@/features/library/queries";
import type { ResourceFilters, ResourcePreset } from "@/features/library/types";

export type ResourceViewPreset = ResourcePreset;

interface PresetConfig {
  title: string;
  description: string;
  icon: React.ReactNode;
  emptyTitle: string;
  emptyDescription: string;
  searchPlaceholder: string;
  filters: ResourceFilters;
  pageSize: number;
}

const presets: Record<ResourceViewPreset, PresetConfig> = {
  all: {
    title: "All Resources",
    description: "Everything you have saved, in one searchable place.",
    icon: <Library />,
    emptyTitle: "Your library is empty",
    emptyDescription: "Save your first resource to start building your personal library.",
    searchPlaceholder: "Search titles, descriptions and links…",
    filters: { preset: "all", sort: "newest" },
    pageSize: 24,
  },
  recent: {
    title: "Recently Saved",
    description: "The newest items in your vault, sorted by the date you saved them.",
    icon: <Clock />,
    emptyTitle: "Nothing saved yet",
    emptyDescription: "Resources you save will appear here, newest first.",
    searchPlaceholder: "Search recently saved…",
    filters: { preset: "recent", sort: "newest" },
    pageSize: RECENT_PAGE_SIZE,
  },
  favorites: {
    title: "Favorites",
    description: "Resources you starred for quick access.",
    icon: <Star />,
    emptyTitle: "No favorites yet",
    emptyDescription: "Tap the star on any resource card to keep it here for quick access.",
    searchPlaceholder: "Search favorites…",
    filters: { preset: "favorites", sort: "newest" },
    pageSize: 24,
  },
  unread: {
    title: "Unread / Unwatched",
    description: "Resources you saved but have not started yet.",
    icon: <BookMarked />,
    emptyTitle: "You are all caught up",
    emptyDescription: "Every saved resource has been started. New saves land here as unread.",
    searchPlaceholder: "Search unread resources…",
    filters: { preset: "unread", sort: "newest" },
    pageSize: 24,
  },
  learning: {
    title: "Currently Learning",
    description: "Resources in progress. Pick one up where you left off.",
    icon: <GraduationCap />,
    emptyTitle: "Nothing in progress",
    emptyDescription: "Use the menu on a resource card and choose “In progress” to track it here.",
    searchPlaceholder: "Search in-progress resources…",
    filters: { preset: "learning", sort: "newest" },
    pageSize: 24,
  },
  completed: {
    title: "Completed",
    description: "Resources you finished. A record of what you have learned.",
    icon: <CircleCheck />,
    emptyTitle: "Nothing completed yet",
    emptyDescription: "Use the menu on a resource card and choose “Completed” when you finish it.",
    searchPlaceholder: "Search completed resources…",
    filters: { preset: "completed", sort: "newest" },
    pageSize: 24,
  },
  archive: {
    title: "Archive",
    description: "Resources moved out of the way. Restore any item to bring it back.",
    icon: <Archive />,
    emptyTitle: "Archive is empty",
    emptyDescription: "Archived resources stay here until you restore them from the card menu.",
    searchPlaceholder: "Search archived resources…",
    filters: { preset: "archive", sort: "newest" },
    pageSize: 24,
  },
};

export async function ResourceView({ preset }: { preset: ResourceViewPreset }) {
  const config = presets[preset];
  const initial = await listResources(config.filters, 0, config.pageSize);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={config.title}
        description={config.description}
        actions={preset !== "archive" ? <SaveResourceButton /> : undefined}
      />

      <ResourceBrowser
        initial={initial}
        filters={config.filters}
        searchPlaceholder={config.searchPlaceholder}
        emptyTitle={config.emptyTitle}
        emptyDescription={config.emptyDescription}
        emptyIcon={config.icon}
        showCollectionFilter={preset !== "archive"}
        allowSave={preset !== "archive"}
        pageSize={config.pageSize}
      />
    </div>
  );
}
