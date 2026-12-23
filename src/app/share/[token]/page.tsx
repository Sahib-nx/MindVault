import type { Metadata } from "next";
import { headers } from "next/headers";

import { PublicShell } from "@/components/layout/public-shell";
import { checkShareViewRateLimit, shareClientKeyFromHeaders } from "@/features/sharing/rate-limit";
import { getPublicSharedResource } from "@/features/sharing/public-queries";
import { PublicShareUnavailable, PublicShareView } from "@/features/sharing/public-share-view";
import { isValidShareToken } from "@/features/sharing/share-core";
import type { PublicSharedResource } from "@/features/sharing/types";

export const metadata: Metadata = {
  title: "Shared resource",
  robots: { index: false, follow: false, nocache: true },
};

export const dynamic = "force-dynamic";

export default async function SharedResourcePage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;

  const headerStore = await headers();
  const rateLimit = checkShareViewRateLimit(
    shareClientKeyFromHeaders((name) => headerStore.get(name)),
  );
  if (!rateLimit.allowed) {
    const seconds = Math.max(1, Math.ceil(rateLimit.retryAfterMs / 1000));
    return (
      <PublicShell>
        <PublicShareUnavailable
          title="Too many requests"
          description={`Too many share link requests from this connection. Wait about ${seconds} seconds and try again.`}
        />
      </PublicShell>
    );
  }

  let resource: PublicSharedResource | null = null;
  if (isValidShareToken(token)) {
    try {
      resource = await getPublicSharedResource(token);
    } catch {
      resource = null;
    }
  }

  return (
    <PublicShell>
      {resource ? <PublicShareView resource={resource} /> : <PublicShareUnavailable />}
    </PublicShell>
  );
}
