import type { Metadata } from "next";

import { ResourceView } from "@/features/library/resource-view";

export const metadata: Metadata = {
  title: "Unread / Unwatched",
};

export default function UnreadPage() {
  return <ResourceView preset="unread" />;
}
