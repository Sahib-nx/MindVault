import { OverviewView } from "@/features/dashboard/overview-view";
import { getOverviewData } from "@/features/library/queries";
import { getPersonalizedRecommendations } from "@/features/recommendations/queries";
import { getRediscoveryPreview } from "@/features/rediscover/queries";
import type { Recommendation } from "@/features/recommendations/types";
import type { RediscoverResult } from "@/features/rediscover/types";

async function loadPreview<T>(loader: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await loader();
  } catch {
    return fallback;
  }
}

export default async function OverviewPage() {
  const [data, rediscovery, recommendations] = await Promise.all([
    getOverviewData(),
    loadPreview<RediscoverResult>(() => getRediscoveryPreview(3), {
      sections: [],
      items: [],
      storageReady: false,
    }),
    loadPreview<{ items: Recommendation[] }>(() => getPersonalizedRecommendations(2), {
      items: [],
    }),
  ]);

  return (
    <OverviewView data={data} rediscovery={rediscovery} recommendations={recommendations.items} />
  );
}
