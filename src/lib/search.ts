import { platformMeta, resourceTypeMeta } from "@/lib/resource-meta";
import type { Collection, Resource, ResourceQuery, SearchResult } from "@/types";

function normalize(value: string) {
  return value.toLowerCase().normalize("NFKD");
}

/**
 * In-memory keyword search over a set of resources.
 *
 * The authenticated app runs keyword, semantic and hybrid search on the
 * server through Postgres (see `src/features/search/`). This pure function is
 * kept as the original in-memory keyword helper and `SearchResult` shape.
 */
export function searchResources(
  resources: Resource[],
  collections: Collection[],
  query: ResourceQuery,
): SearchResult {
  const tokens = normalize(query.text ?? "")
    .split(/\s+/)
    .map((token) => token.trim())
    .filter(Boolean);

  const collectionById = new Map(collections.map((collection) => [collection.id, collection]));

  const scored = resources
    .filter((resource) => {
      if (query.type && query.type !== "all" && resource.type !== query.type) return false;
      if (
        query.collectionId &&
        query.collectionId !== "all" &&
        !resource.collectionIds.includes(query.collectionId)
      ) {
        return false;
      }
      if (query.favoritesOnly && !resource.favorite) return false;
      if (query.status && query.status !== "all" && resource.status !== query.status) return false;
      return true;
    })
    .map((resource) => {
      if (tokens.length === 0) return { resource, score: 0 };

      const collectionsList = resource.collectionIds
        .map((id) => collectionById.get(id)?.name ?? "")
        .join(" ");
      const title = normalize(resource.title);
      const description = normalize(resource.description);
      const url = normalize(resource.url);
      const tags = normalize(resource.tags.join(" "));
      const collectionName = normalize(collectionsList);
      const meta = normalize(
        `${platformMeta[resource.platform].label} ${resourceTypeMeta[resource.type].label} ${resource.type}`,
      );

      let score = 0;
      for (const token of tokens) {
        let matched = false;
        if (title.includes(token)) {
          score += 6;
          matched = true;
        }
        if (tags.includes(token)) {
          score += 4;
          matched = true;
        }
        if (collectionName.includes(token)) {
          score += 3;
          matched = true;
        }
        if (description.includes(token)) {
          score += 2;
          matched = true;
        }
        if (url.includes(token)) {
          score += 1;
          matched = true;
        }
        if (meta.includes(token)) {
          score += 1;
          matched = true;
        }
        if (!matched) return { resource, score: -1 };
      }
      return { resource, score };
    })
    .filter((entry) => entry.score >= 0);

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return new Date(b.resource.savedAt).getTime() - new Date(a.resource.savedAt).getTime();
  });

  const matched = scored.map((entry) => entry.resource);
  return { resources: matched, mode: "keyword", total: matched.length };
}

/** Returns true when a query has text to search for. */
export function hasSearchText(query: ResourceQuery) {
  return Boolean(query.text?.trim());
}
