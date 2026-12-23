import type { Metadata } from "next";

import { PageHeader } from "@/components/shared/page-header";
import { getAllResourceShares } from "@/features/sharing/queries";
import { SharedLinksManager } from "@/features/sharing/shared-links-manager";
import type { SharedLinkListItem } from "@/features/sharing/types";

export const metadata: Metadata = {
  title: "Shared links",
};

export default async function SharedLinksPage() {
  let shares: SharedLinkListItem[] = [];
  try {
    shares = await getAllResourceShares();
  } catch {
    // Before the Phase 8 migration is applied, show an empty state instead of crashing.
    shares = [];
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Shared links"
        description="Review and revoke the read-only links you created for individual resources. Revoking a link disables public access immediately and never deletes the resource."
      />
      <SharedLinksManager initialShares={shares} />
    </div>
  );
}
