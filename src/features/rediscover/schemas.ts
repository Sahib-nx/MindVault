import { z } from "zod";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const rediscoveryResourceInputSchema = z.object({
  resourceId: z.string().regex(UUID_RE, { error: "Invalid resource id." }),
});

export const loadMoreRediscoveryInputSchema = z.object({
  section: z.enum(["forgotten", "recent_unexplored", "continue_learning", "important", "random"]),
  offset: z.number().int().min(0).max(200),
  limit: z.number().int().min(1).max(12).optional(),
  excludeIds: z
    .array(z.string().regex(UUID_RE, { error: "Invalid resource id." }))
    .max(48)
    .optional(),
});

export const loadRelatedResourcesInputSchema = z.object({
  resourceId: z.string().regex(UUID_RE, { error: "Invalid resource id." }),
  limit: z.number().int().min(1).max(12).optional(),
});
