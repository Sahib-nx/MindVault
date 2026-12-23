import type { Metadata } from "next";

import { ResourceView } from "@/features/library/resource-view";

export const metadata: Metadata = {
  title: "Archive",
};

export default function ArchivePage() {
  return <ResourceView preset="archive" />;
}
