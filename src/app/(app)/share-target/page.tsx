import type { Metadata } from "next";

import { ShareTargetCapture } from "@/features/library/share-target-capture";

export const metadata: Metadata = {
  title: "Share to MindVault",
  robots: { index: false, follow: false, nocache: true },
};

function firstValue(value: string | string[] | undefined): string {
  if (Array.isArray(value)) return typeof value[0] === "string" ? value[0] : "";
  return typeof value === "string" ? value : "";
}

export default async function ShareTargetPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const title = firstValue(params.title).slice(0, 500);
  const text = firstValue(params.text).slice(0, 5000);
  const url = firstValue(params.url).slice(0, 2048);

  return <ShareTargetCapture title={title} text={text} url={url} />;
}
