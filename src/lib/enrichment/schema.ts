import { z } from "zod";

import { sanitizeTagNames, MAX_TAGS_PER_RESOURCE } from "@/features/library/tag-utils";
import { resourceTypeSchema } from "@/features/library/schemas";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Strict schema for the JSON object returned by the enrichment provider.
 * Unknown fields, wrong types and overlong values are rejected instead of
 * being partially trusted. Optional fields may be omitted or null.
 */
export const enrichmentOutputSchema = z
  .object({
    summary: z.string().trim().min(1).max(2000),
    title: z.string().trim().max(500).nullable().optional(),
    description: z.string().trim().max(5000).nullable().optional(),
    type: resourceTypeSchema.nullable().optional(),
    tags: z.array(z.string().trim().max(120)).max(24).nullable().optional(),
    collection_id: z
      .string()
      .regex(UUID_RE, { error: "Invalid collection id." })
      .nullable()
      .optional(),
    new_collection_name: z.string().trim().max(80).nullable().optional(),
  })
  .strict();

export type EnrichmentOutput = z.infer<typeof enrichmentOutputSchema>;

export interface EnrichmentRpcResult {
  summary: string;
  title: string | null;
  description: string | null;
  type: "video" | "reel" | "article" | "pdf" | "book" | "course" | null;
  tags: string[];
  collection_id: string | null;
  new_collection_name: string | null;
}

export type ParseEnrichmentResult =
  { ok: true; result: EnrichmentRpcResult } | { ok: false; errorCode: "malformed_response" };

function stripCodeFences(raw: string): string {
  let text = raw.trim();
  const fence = text.match(/^```(?:json|JSON)?\s*([\s\S]*?)\s*```$/);
  if (fence) text = fence[1].trim();
  return text;
}

function extractJsonObject(text: string): string | null {
  const trimmed = text.trim();
  if (trimmed.startsWith("{") && trimmed.endsWith("}")) return trimmed;
  const start = trimmed.indexOf("{");
  const end = trimmed.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  return trimmed.slice(start, end + 1);
}

/**
 * Parses and validates raw provider text. Returns only normalized, bounded
 * fields; raw model output is never stored or returned to the client.
 */
export function parseEnrichmentOutput(raw: string): ParseEnrichmentResult {
  if (typeof raw !== "string" || !raw.trim()) {
    return { ok: false, errorCode: "malformed_response" };
  }
  const candidate = extractJsonObject(stripCodeFences(raw));
  if (!candidate) return { ok: false, errorCode: "malformed_response" };

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(candidate);
  } catch {
    return { ok: false, errorCode: "malformed_response" };
  }

  const parsed = enrichmentOutputSchema.safeParse(parsedJson);
  if (!parsed.success) return { ok: false, errorCode: "malformed_response" };

  const data = parsed.data;
  const summary = data.summary.trim();
  if (!summary) return { ok: false, errorCode: "malformed_response" };

  const tags = sanitizeTagNames(data.tags ?? [], MAX_TAGS_PER_RESOURCE);
  const title = data.title?.trim() || null;
  const description = data.description?.trim() || null;
  const collectionId = data.collection_id?.trim().toLowerCase() || null;
  const newCollectionName = data.new_collection_name?.trim().slice(0, 80) || null;

  return {
    ok: true,
    result: {
      summary,
      title,
      description,
      type: data.type ?? null,
      tags,
      collection_id: collectionId,
      new_collection_name: newCollectionName,
    },
  };
}
