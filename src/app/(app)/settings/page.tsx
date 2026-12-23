import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { SettingsView } from "@/features/settings/settings-view";
import { loadAISettingsSummary } from "@/features/settings/ai-settings";
import { loadEmbeddingSettingsSummary } from "@/lib/embeddings/embedding-service";
import { getCurrentUser } from "@/lib/auth/server";

export const metadata: Metadata = {
  title: "Settings",
};

export default async function SettingsPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");

  const [aiSummary, embeddingSummary] = await Promise.all([
    loadAISettingsSummary(user.id),
    loadEmbeddingSettingsSummary(user.id),
  ]);

  return (
    <SettingsView
      user={user}
      initialAiSummary={aiSummary}
      initialEmbeddingSummary={embeddingSummary}
    />
  );
}
