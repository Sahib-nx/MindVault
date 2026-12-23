import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { HighlightsView } from "@/features/highlights/highlights-view";
import { listHighlights } from "@/features/highlights/queries";
import { listResourceOptions } from "@/features/library/queries";
import { getCurrentUser } from "@/lib/auth/server";

export const metadata: Metadata = {
  title: "Highlights",
};

export default async function HighlightsPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");

  const [highlightsResult, optionsResult] = await Promise.allSettled([
    listHighlights({}, 0, 20),
    listResourceOptions(100),
  ]);

  const initial =
    highlightsResult.status === "fulfilled"
      ? highlightsResult.value
      : { highlights: [] as Awaited<ReturnType<typeof listHighlights>>["highlights"], total: 0 };
  const resourceOptions = optionsResult.status === "fulfilled" ? optionsResult.value : [];

  return (
    <HighlightsView
      initialHighlights={initial.highlights}
      initialTotal={initial.total}
      resourceOptions={resourceOptions}
    />
  );
}
