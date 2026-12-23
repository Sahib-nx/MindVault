import type { Metadata } from "next";

import { CollectionsView } from "@/features/collections/collections-view";
import { getCollectionsWithCounts } from "@/features/library/queries";

export const metadata: Metadata = {
  title: "Collections",
};

export default async function CollectionsPage() {
  const items = await getCollectionsWithCounts();
  return <CollectionsView items={items} />;
}
