import type { Metadata } from "next";

import { ResourceView } from "@/features/library/resource-view";

export const metadata: Metadata = {
  title: "Recently Saved",
};

export default function RecentlySavedPage() {
  return <ResourceView preset="recent" />;
}
