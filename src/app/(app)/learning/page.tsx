import type { Metadata } from "next";

import { ResourceView } from "@/features/library/resource-view";

export const metadata: Metadata = {
  title: "Currently Learning",
};

export default function LearningPage() {
  return <ResourceView preset="learning" />;
}
