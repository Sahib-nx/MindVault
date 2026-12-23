import type { Metadata } from "next";

import { ResourceView } from "@/features/library/resource-view";

export const metadata: Metadata = {
  title: "Favorites",
};

export default function FavoritesPage() {
  return <ResourceView preset="favorites" />;
}
