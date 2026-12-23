export interface QueryEmbeddingCacheOptions {
  /** Maximum number of cached query vectors. */
  maxEntries?: number;
  /** Time-to-live for each entry in milliseconds. */
  ttlMs?: number;
  /** Injectable clock for tests. */
  now?: () => number;
}

interface CacheEntry {
  vector: string;
  expiresAt: number;
}

/**
 * Small bounded in-memory cache for query embeddings.
 *
 * Pagination ("load more") and repeated identical searches reuse the same
 * query vector instead of calling the embedding provider again. Keys are
 * SHA-256 hashes of the query text, so raw search text is not retained in the
 * cache. This is a per-instance optimisation only; correctness never depends
 * on it.
 */
export class QueryEmbeddingCache {
  private readonly entries = new Map<string, CacheEntry>();
  private readonly maxEntries: number;
  private readonly ttlMs: number;
  private readonly now: () => number;

  constructor(options: QueryEmbeddingCacheOptions = {}) {
    this.maxEntries = Math.max(1, options.maxEntries ?? 128);
    this.ttlMs = Math.max(1_000, options.ttlMs ?? 5 * 60_000);
    this.now = options.now ?? Date.now;
  }

  get(key: string): string | null {
    const entry = this.entries.get(key);
    if (!entry) return null;
    if (entry.expiresAt <= this.now()) {
      this.entries.delete(key);
      return null;
    }
    // Refresh recency for simple LRU-like eviction.
    this.entries.delete(key);
    this.entries.set(key, entry);
    return entry.vector;
  }

  set(key: string, vector: string): void {
    if (this.entries.has(key)) this.entries.delete(key);
    this.entries.set(key, { vector, expiresAt: this.now() + this.ttlMs });
    while (this.entries.size > this.maxEntries) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
    }
  }

  clear(): void {
    this.entries.clear();
  }

  get size(): number {
    return this.entries.size;
  }
}
