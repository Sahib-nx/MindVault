import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { CollectionDetail } from "@/features/collections/collection-detail";
import { getCollectionDetail } from "@/features/library/queries";
import { isUuid } from "@/features/library/schemas";

export const metadata: Metadata = {
  title: "Collection",
};

export default async function CollectionDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const collectionId = decodeURIComponent(id);
  if (!isUuid(collectionId)) notFound();

  const detail = await getCollectionDetail(collectionId);
  if (!detail) notFound();

  return <CollectionDetail detail={detail} />;
}
