import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { getPersonalizedRecommendations } from "@/features/recommendations/queries";
import { getRediscoveryFeed } from "@/features/rediscover/queries";
import { RediscoverView } from "@/features/rediscover/rediscover-view";
import type { RediscoverSectionData } from "@/features/rediscover/types";
import type { Recommendation } from "@/features/recommendations/types";
import { getCurrentUser } from "@/lib/auth/server";

export const metadata: Metadata = {
  title: "Rediscover",
};

export default async function RediscoverPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");

  const [rediscoveryResult, recommendationsResult] = await Promise.allSettled([
    getRediscoveryFeed(),
    getPersonalizedRecommendations(4),
  ]);

  const rediscovery =
    rediscoveryResult.status === "fulfilled"
      ? rediscoveryResult.value
      : { sections: [] as RediscoverSectionData[], items: [], storageReady: false };
  const recommendations =
    recommendationsResult.status === "fulfilled"
      ? recommendationsResult.value
      : { items: [] as Recommendation[], storageReady: false, usedEmbeddings: false };

  return (
    <RediscoverView
      initialSections={rediscovery.sections}
      storageReady={rediscovery.storageReady}
      loadError={rediscoveryResult.status === "rejected"}
      recommendations={recommendations.items}
      recommendationsStorageReady={recommendations.storageReady}
      recommendationsError={recommendationsResult.status === "rejected"}
      usedEmbeddings={recommendations.usedEmbeddings}
    />
  );
}
