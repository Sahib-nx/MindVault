import { EMBEDDING_CONFIG } from "@/lib/embeddings/config";

/**
 * Formats a numeric embedding as the text literal accepted by pgvector's
 * `vector` input parser (`[0.1,0.2,...]`). Rejects wrong dimensions and
 * non-finite values so malformed provider responses never reach Postgres.
 */
export function formatEmbeddingVector(
  values: unknown,
  expectedDimensions = EMBEDDING_CONFIG.dimensions,
): string {
  if (!Array.isArray(values) || values.length !== expectedDimensions) {
    throw new Error("Embedding vector has an unexpected number of dimensions.");
  }
  const parts: string[] = [];
  for (const value of values) {
    if (typeof value !== "number" || !Number.isFinite(value)) {
      throw new Error("Embedding vector contains a non-finite value.");
    }
    parts.push(value.toString());
  }
  return `[${parts.join(",")}]`;
}

/** Validates a vector text literal length before sending it to Postgres. */
export function isValidVectorLiteral(value: unknown, maxLength = 100_000): value is string {
  return (
    typeof value === "string" &&
    value.length > 2 &&
    value.length <= maxLength &&
    value.startsWith("[") &&
    value.endsWith("]")
  );
}
