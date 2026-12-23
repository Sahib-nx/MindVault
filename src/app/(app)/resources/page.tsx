import type { Metadata } from "next";

import { ResourceView } from "@/features/library/resource-view";

export const metadata: Metadata = {
  title: "All Resources",
};

export default function AllResourcesPage() {
  return <ResourceView preset="all" />;
}
