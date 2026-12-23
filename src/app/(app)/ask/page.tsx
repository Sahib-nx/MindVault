import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { AskView } from "@/features/ask/ask-view";
import { loadAISettingsSummary } from "@/features/settings/ai-settings";
import { listConversationsForUser } from "@/lib/ask/repository";
import type { AskProviderInfo } from "@/lib/ask/types";
import { getCurrentUser } from "@/lib/auth/server";
import { loadEmbeddingSettingsSummary } from "@/lib/embeddings/embedding-service";
import { getSemanticAvailability } from "@/lib/embeddings/readiness";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = {
  title: "Ask MindVault",
};

export default async function AskPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");

  const supabase = await createClient();
  const [aiSummary, embeddingSummary, conversations] = await Promise.all([
    loadAISettingsSummary(user.id, supabase),
    loadEmbeddingSettingsSummary(user.id, supabase),
    listConversationsForUser(supabase, user.id),
  ]);

  const availability = getSemanticAvailability(embeddingSummary);
  const providerSummary = aiSummary.providers.find((item) => item.id === aiSummary.activeProvider);
  const selectedModel = providerSummary?.models.find(
    (model) => model.id === aiSummary.selectedModelId,
  );

  const providerInfo: AskProviderInfo = {
    activeProvider: aiSummary.activeProvider,
    activeProviderDisplayName: providerSummary?.displayName ?? null,
    answerModelId: selectedModel?.id ?? providerSummary?.defaultModelId ?? null,
    answerModelDisplayName:
      selectedModel?.displayName ?? providerSummary?.defaultModelDisplayName ?? null,
    embeddingModelDisplayName: embeddingSummary.embeddingModelDisplayName,
    credentialConfigured: providerSummary?.configured ?? false,
    encryptionConfigured: aiSummary.encryptionConfigured,
    semanticAvailable: availability.available,
    availabilityMessage: availability.message,
  };

  return <AskView initialConversations={conversations} providerInfo={providerInfo} />;
}
