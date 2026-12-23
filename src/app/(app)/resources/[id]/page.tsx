import type { Metadata } from "next";
import { after } from "next/server";
import { notFound } from "next/navigation";

import { ResourceDetail } from "@/features/library/resource-detail";
import { ResourceKnowledge } from "@/features/library/resource-knowledge";
import { getResourceById } from "@/features/library/queries";
import { isUuid } from "@/features/library/schemas";
import { getHighlightsForResource } from "@/features/highlights/queries";
import { getNotesForResource } from "@/features/notes/queries";
import { getRelatedResources } from "@/features/recommendations/queries";
import { getRemindersForResource } from "@/features/reminders/queries";
import { getResourceShares } from "@/features/sharing/queries";
import { ResourceSharePanel } from "@/features/sharing/resource-share-panel";
import type { ResourceShareSummary } from "@/features/sharing/types";
import { markResourceViewed } from "@/lib/view-tracking";

export const metadata: Metadata = {
  title: "Resource",
};

export default async function ResourceDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const resourceId = decodeURIComponent(id);
  if (!isUuid(resourceId)) notFound();

  const resource = await getResourceById(resourceId);
  if (!resource) notFound();

  // A genuine detail view is the only thing that records last_viewed_at.
  // It runs after the response and never blocks the page.
  after(async () => {
    await markResourceViewed(resourceId);
  });

  // Run all independent secondary queries in parallel so a slow share or
  // recommendation lookup never blocks notes, highlights or reminders.
  const [notesResult, highlightsResult, remindersResult, sharesResult, relatedResult] =
    await Promise.allSettled([
      getNotesForResource(resourceId),
      getHighlightsForResource(resourceId),
      getRemindersForResource(resourceId),
      getResourceShares(resourceId),
      getRelatedResources(resourceId, 4),
    ]);

  const storageReady =
    notesResult.status === "fulfilled" &&
    highlightsResult.status === "fulfilled" &&
    remindersResult.status === "fulfilled";
  const notes: Awaited<ReturnType<typeof getNotesForResource>> =
    notesResult.status === "fulfilled" ? notesResult.value : [];
  const highlights: Awaited<ReturnType<typeof getHighlightsForResource>> =
    highlightsResult.status === "fulfilled" ? highlightsResult.value : [];
  const reminders: Awaited<ReturnType<typeof getRemindersForResource>> =
    remindersResult.status === "fulfilled" ? remindersResult.value : [];

  const sharingReady = sharesResult.status === "fulfilled";
  const shares: ResourceShareSummary[] =
    sharesResult.status === "fulfilled" ? sharesResult.value : [];
  const related: Awaited<ReturnType<typeof getRelatedResources>>["items"] =
    relatedResult.status === "fulfilled" ? relatedResult.value.items : [];

  return (
    <div className="flex flex-col gap-6">
      <ResourceDetail resource={resource} />
      <ResourceSharePanel key={resource.id} resourceId={resource.id} initialShares={shares} />
      {!sharingReady && (
        <p role="status" className="text-muted-foreground text-xs">
          Share links could not be loaded right now. The resource itself is unaffected.
        </p>
      )}
      <ResourceKnowledge
        resourceId={resource.id}
        resourceTitle={resource.title}
        notes={notes}
        highlights={highlights}
        reminders={reminders}
        related={related}
        storageReady={storageReady}
      />
    </div>
  );
}
