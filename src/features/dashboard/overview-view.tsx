"use client";

import * as React from "react";
import Link from "next/link";
import {
  Archive,
  ArrowRight,
  ArrowUpRight,
  BookMarked,
  Compass,
  FolderKanban,
  FolderPlus,
  GraduationCap,
  Library,
  Plus,
  Search,
  Sparkles,
  Star,
} from "lucide-react";

import { PlatformBadge } from "@/components/shared/resource-badges";
import { ResourceCard } from "@/components/shared/resource-card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { useLibrary } from "@/features/library/library-provider";
import type { OverviewData } from "@/features/library/types";
import type { Recommendation } from "@/features/recommendations/types";
import {
  describeRecommendationExplanation,
  RECOMMENDATION_REASON_LABELS,
  REDISCOVER_REASON_BADGE_LABELS,
} from "@/features/rediscover/labels";
import type { RediscoverResult } from "@/features/rediscover/types";
import { platformMeta } from "@/lib/resource-meta";
import { formatRelativeDate, pluralize } from "@/lib/utils";
import type { Platform } from "@/types";

const supportedSources: Platform[] = [
  "youtube",
  "instagram",
  "website",
  "whatsapp",
  "document",
  "book",
];

const sourceNotes: Record<Platform, string> = {
  youtube: "Videos & talks",
  instagram: "Reels & posts",
  website: "Articles & sites",
  whatsapp: "Shared links",
  document: "PDFs & docs",
  book: "Books & notes",
};

function SectionHeading({
  title,
  description,
  action,
}: {
  title: string;
  description?: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div className="space-y-1">
        <h2 className="text-lg font-semibold tracking-tight">{title}</h2>
        {description && <p className="text-muted-foreground text-sm">{description}</p>}
      </div>
      {action}
    </div>
  );
}

function StatCard({
  label,
  value,
  hint,
  icon: Icon,
}: {
  label: string;
  value: number;
  hint: string;
  icon: React.ComponentType<{ className?: string }>;
}) {
  return (
    <Card className="gap-0 p-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-muted-foreground text-xs font-medium tracking-wide uppercase">
            {label}
          </p>
          <p className="mt-2 text-3xl font-semibold tracking-tight tabular-nums">{value}</p>
        </div>
        <span className="bg-accent text-accent-foreground flex size-9 items-center justify-center rounded-lg">
          <Icon className="size-[18px]" />
        </span>
      </div>
      <p className="text-muted-foreground mt-3 text-xs">{hint}</p>
    </Card>
  );
}

export function OverviewView({
  data,
  rediscovery = { sections: [], items: [], storageReady: false },
  recommendations = [],
}: {
  data: OverviewData;
  rediscovery?: RediscoverResult;
  recommendations?: Recommendation[];
}) {
  const { stats, recentlySaved, continueLearning, favoritePreview } = data;
  const { getCollection, openSaveDialog, openCreateCollection } = useLibrary();
  const rediscoveryPreview = rediscovery.items.slice(0, 3);
  const recommendationPreview = recommendations.slice(0, 2);
  const showRediscoverySection = rediscoveryPreview.length > 0 || recommendationPreview.length > 0;

  return (
    <div className="flex flex-col gap-8">
      {/* Welcome */}
      <section className="border-border bg-card shadow-card relative overflow-hidden rounded-2xl border p-6 sm:p-8 lg:p-10">
        <div
          aria-hidden
          className="bg-dot-grid pointer-events-none absolute inset-0 [mask-image:linear-gradient(to_left,transparent_20%,black)] opacity-50"
        />
        <div
          aria-hidden
          className="bg-primary/18 pointer-events-none absolute -top-28 -right-20 size-80 rounded-full blur-3xl"
        />
        <div className="relative z-10 flex flex-col gap-8 lg:flex-row lg:items-center lg:justify-between">
          <div className="max-w-2xl">
            <p className="text-primary text-xs font-semibold tracking-[0.14em] uppercase">
              Save anything once. Find it whenever you need it.
            </p>
            <h2 className="text-balance-title font-display mt-3 text-[2.1rem] leading-[1.08] tracking-tight sm:text-5xl">
              Your knowledge, <span className="text-primary italic">all in one place.</span>
            </h2>
            <p className="text-muted-foreground mt-4 max-w-xl text-[15px] leading-relaxed">
              Save useful things from anywhere on the internet and find them whenever you need them.
            </p>
            <div className="mt-6 flex flex-wrap items-center gap-2.5">
              <Button size="lg" onClick={() => openSaveDialog()}>
                <Plus />
                Save a resource
              </Button>
              <Button size="lg" variant="outline" onClick={openCreateCollection}>
                <FolderPlus />
                Create a collection
              </Button>
              <Button size="lg" variant="ghost" asChild>
                <Link href="/ask">
                  <Sparkles />
                  Open Ask MindVault
                </Link>
              </Button>
            </div>
          </div>

          <div className="border-border bg-background/70 w-full max-w-sm shrink-0 rounded-xl border p-4 backdrop-blur-sm">
            <p className="text-muted-foreground px-1 pb-3 text-xs font-semibold tracking-[0.12em] uppercase">
              Built for everything you save
            </p>
            <ul className="grid grid-cols-2 gap-2">
              {supportedSources.map((platform) => {
                const meta = platformMeta[platform];
                const Icon = meta.icon;
                return (
                  <li
                    key={platform}
                    className="border-border/70 bg-card/70 flex items-center gap-2.5 rounded-lg border px-2.5 py-2"
                  >
                    <Icon className="text-primary size-4 shrink-0" aria-hidden />
                    <span className="min-w-0">
                      <span className="block truncate text-xs font-medium">{meta.label}</span>
                      <span className="text-muted-foreground block truncate text-[11px]">
                        {sourceNotes[platform]}
                      </span>
                    </span>
                  </li>
                );
              })}
            </ul>
          </div>
        </div>
      </section>

      {/* Statistics */}
      <section className="flex flex-col gap-4">
        <SectionHeading title="Quick statistics" description="Counted live from your library." />
        <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
          <StatCard
            label="Saved resources"
            value={stats.activeCount}
            hint={`${stats.archivedCount} archived, not counted`}
            icon={Library}
          />
          <StatCard
            label="Collections"
            value={stats.collectionCount}
            hint="Group related resources"
            icon={FolderKanban}
          />
          <StatCard
            label="Favorites"
            value={stats.favoritesCount}
            hint="Starred for quick access"
            icon={Star}
          />
          <StatCard
            label="Currently learning"
            value={stats.learningCount}
            hint="Resources in progress"
            icon={GraduationCap}
          />
        </div>
      </section>

      {/* Rediscovery and recommendations preview */}
      {showRediscoverySection && (
        <section className="flex flex-col gap-4">
          <SectionHeading
            title="Rediscover and recommendations"
            description="From your own library, with reasons you can check."
            action={
              <Button variant="ghost" size="sm" asChild>
                <Link href="/rediscover">
                  Open Rediscover
                  <ArrowRight />
                </Link>
              </Button>
            }
          />
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {rediscoveryPreview.length > 0 && (
              <Card>
                <CardHeader className="flex-row items-start justify-between gap-3">
                  <div className="space-y-1">
                    <CardTitle className="flex items-center gap-2">
                      <Compass className="text-primary size-4" aria-hidden />
                      Worth another look
                    </CardTitle>
                    <CardDescription>
                      Older saves or in-progress items you have not opened recently.
                    </CardDescription>
                  </div>
                </CardHeader>
                <CardContent className="flex flex-col gap-2">
                  {rediscoveryPreview.map(({ resource, reason }) => (
                    <Link
                      key={resource.id}
                      href={`/resources/${resource.id}`}
                      className="border-border/70 bg-background/50 hover:border-primary/35 hover:bg-accent/40 focus-visible:ring-ring flex items-center gap-3 rounded-lg border p-3 transition-colors focus-visible:ring-2 focus-visible:outline-none"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="line-clamp-1 text-sm font-medium">{resource.title}</p>
                        <p className="text-muted-foreground mt-0.5 flex flex-wrap items-center gap-2 text-xs">
                          <Badge variant="outline">{REDISCOVER_REASON_BADGE_LABELS[reason]}</Badge>
                          <span className="truncate">
                            Saved {formatRelativeDate(resource.savedAt).toLowerCase()}
                          </span>
                        </p>
                      </div>
                      <ArrowUpRight className="text-muted-foreground size-4 shrink-0" aria-hidden />
                    </Link>
                  ))}
                </CardContent>
              </Card>
            )}

            {recommendationPreview.length > 0 && (
              <Card>
                <CardHeader className="flex-row items-start justify-between gap-3">
                  <div className="space-y-1">
                    <CardTitle className="flex items-center gap-2">
                      <Sparkles className="text-primary size-4" aria-hidden />
                      Recommended from your library
                    </CardTitle>
                    <CardDescription>
                      Related items explained by shared tags, collections, type or ready embeddings.
                    </CardDescription>
                  </div>
                </CardHeader>
                <CardContent className="flex flex-col gap-2">
                  {recommendationPreview.map(({ resource, reason, explanation }) => (
                    <Link
                      key={resource.id}
                      href={`/resources/${resource.id}`}
                      className="border-border/70 bg-background/50 hover:border-primary/35 hover:bg-accent/40 focus-visible:ring-ring flex items-center gap-3 rounded-lg border p-3 transition-colors focus-visible:ring-2 focus-visible:outline-none"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="line-clamp-1 text-sm font-medium">{resource.title}</p>
                        <p className="text-muted-foreground mt-0.5 text-xs leading-relaxed">
                          {describeRecommendationExplanation(explanation)}
                        </p>
                        <Badge variant="outline" className="mt-1.5">
                          {RECOMMENDATION_REASON_LABELS[reason]}
                        </Badge>
                      </div>
                      <ArrowUpRight className="text-muted-foreground size-4 shrink-0" aria-hidden />
                    </Link>
                  ))}
                </CardContent>
              </Card>
            )}
          </div>
        </section>
      )}

      {/* Recently saved */}
      <section className="flex flex-col gap-4">
        <SectionHeading
          title="Recently saved"
          action={
            <Button variant="ghost" size="sm" asChild>
              <Link href="/recently-saved">
                View all
                <ArrowRight />
              </Link>
            </Button>
          }
        />
        {recentlySaved.length > 0 ? (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {recentlySaved.map((resource, index) => (
              <ResourceCard
                key={resource.id}
                resource={resource}
                variant="grid"
                priority={index < 3}
              />
            ))}
          </div>
        ) : (
          <EmptyState
            icon={<Library />}
            title="No saved resources yet"
            description="Save your first link to see it here."
            action={
              <Button onClick={() => openSaveDialog()}>
                <Plus />
                Save a resource
              </Button>
            }
          />
        )}
      </section>

      {/* Continue learning + favorites */}
      <section className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader className="flex-row items-start justify-between gap-3">
            <div className="space-y-1">
              <CardTitle>Continue learning</CardTitle>
              <CardDescription>Pick up where you left off.</CardDescription>
            </div>
            <Button variant="ghost" size="sm" asChild>
              <Link href="/learning">
                View all
                <ArrowRight />
              </Link>
            </Button>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            {continueLearning.length > 0 ? (
              continueLearning.map((resource) => (
                <Link
                  key={resource.id}
                  href={`/resources/${resource.id}`}
                  className="border-border/70 bg-background/50 hover:border-primary/35 hover:bg-accent/40 focus-visible:ring-ring flex items-center gap-3 rounded-lg border p-3 transition-colors focus-visible:ring-2 focus-visible:outline-none"
                >
                  <span className="bg-accent text-accent-foreground flex size-9 shrink-0 items-center justify-center rounded-lg">
                    <GraduationCap className="size-4" aria-hidden />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="line-clamp-1 text-sm font-medium">{resource.title}</p>
                    <p className="text-muted-foreground mt-0.5 flex items-center gap-2 text-xs">
                      <span className="truncate">
                        {getCollection(resource.collectionId)?.name ?? "No collection"}
                      </span>
                      <span aria-hidden>·</span>
                      <span className="truncate">
                        Saved {formatRelativeDate(resource.savedAt).toLowerCase()}
                      </span>
                    </p>
                  </div>
                </Link>
              ))
            ) : (
              <EmptyState
                size="sm"
                icon={<GraduationCap />}
                title="Nothing in progress"
                description="Open a resource menu and choose “In progress” to track it here."
              />
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex-row items-start justify-between gap-3">
            <div className="space-y-1">
              <CardTitle>Favorite resources</CardTitle>
              <CardDescription>Starred items you return to often.</CardDescription>
            </div>
            <Button variant="ghost" size="sm" asChild>
              <Link href="/favorites">
                View all
                <ArrowRight />
              </Link>
            </Button>
          </CardHeader>
          <CardContent className="flex flex-col gap-2">
            {favoritePreview.length > 0 ? (
              favoritePreview.map((resource) => (
                <Link
                  key={resource.id}
                  href={`/resources/${resource.id}`}
                  className="border-border/70 bg-background/50 hover:border-primary/35 hover:bg-accent/40 focus-visible:ring-ring flex items-center gap-3 rounded-lg border p-3 transition-colors focus-visible:ring-2 focus-visible:outline-none"
                >
                  <Star className="size-4 shrink-0 fill-amber-400 text-amber-400" aria-hidden />
                  <div className="min-w-0 flex-1">
                    <p className="line-clamp-1 text-sm font-medium">{resource.title}</p>
                    <p className="text-muted-foreground mt-0.5 flex items-center gap-2 text-xs">
                      <PlatformBadge platform={resource.platform} />
                      <span className="truncate">
                        Saved {formatRelativeDate(resource.savedAt).toLowerCase()}
                      </span>
                    </p>
                  </div>
                </Link>
              ))
            ) : (
              <EmptyState
                size="sm"
                icon={<Star />}
                title="No favorites yet"
                description="Use the star button on any resource card to add it here."
              />
            )}
          </CardContent>
        </Card>
      </section>

      {/* Organize entry points */}
      <section className="flex flex-col gap-4">
        <SectionHeading
          title="Organize your library"
          description="Places to start from your saved resources."
        />
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <EntryPoint
            href="/unread"
            icon={BookMarked}
            title="Review unread items"
            description={`${pluralize(stats.unreadCount, "resource")} waiting to be started.`}
          />
          <EntryPoint
            href="/collections"
            icon={FolderKanban}
            title="Browse collections"
            description={`${pluralize(stats.collectionCount, "collection")} grouping your resources.`}
          />
          <EntryPoint
            href="/search"
            icon={Search}
            title="Find anything"
            description="Search titles, descriptions and links by keyword."
          />
          <EntryPoint
            href="/archive"
            icon={Archive}
            title="Check the archive"
            description={`${pluralize(stats.archivedCount, "archived resource")} kept out of the way.`}
          />
        </div>
      </section>

      <p className="sr-only" aria-live="polite">
        {stats.activeCount} saved resources, {stats.collectionCount} collections,{" "}
        {stats.favoritesCount} favorites, {stats.learningCount} in progress.
      </p>
    </div>
  );
}

function EntryPoint({
  href,
  icon: Icon,
  title,
  description,
}: {
  href: string;
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  description: string;
}) {
  return (
    <Link
      href={href}
      className="group border-border bg-card shadow-card hover:border-primary/35 hover:shadow-pop focus-visible:ring-ring flex items-start gap-3 rounded-xl border p-4 transition-[border-color,box-shadow,transform] duration-200 outline-none hover:-translate-y-0.5 focus-visible:ring-2"
    >
      <span className="bg-accent text-accent-foreground flex size-9 shrink-0 items-center justify-center rounded-lg">
        <Icon className="size-[18px]" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1.5 text-sm font-semibold tracking-tight">
          {title}
          <ArrowUpRight
            className="text-muted-foreground size-3.5 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5"
            aria-hidden
          />
        </span>
        <span className="text-muted-foreground mt-1 block text-xs leading-relaxed">
          {description}
        </span>
      </span>
    </Link>
  );
}
