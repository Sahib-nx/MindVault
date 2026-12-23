import type { Metadata } from "next";

import { ResourceView } from "@/features/library/resource-view";

export const metadata: Metadata = {
  title: "Completed",
};

export default function CompletedPage() {
  return <ResourceView preset="completed" />;
}
