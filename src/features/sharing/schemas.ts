import { z } from "zod";

import { MAX_SHARE_EXPIRY_DAYS } from "@/features/sharing/share-core";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const uuidSchema = z.string().regex(UUID_RE, { error: "Invalid identifier." });

/**
 * Client input for creating a share link. Unknown fields (such as a client
 * supplied user_id, token or token_hash) are stripped by Zod and never used.
 */
export const createShareInputSchema = z.object({
  resourceId: uuidSchema,
  expiresInDays: z
    .number()
    .int()
    .min(1, { error: "Expiry must be between 1 and 365 days." })
    .max(MAX_SHARE_EXPIRY_DAYS, { error: "Expiry must be between 1 and 365 days." })
    .nullable()
    .optional()
    .default(null),
});
export type CreateShareInput = z.input<typeof createShareInputSchema>;

export const revokeShareInputSchema = z.object({
  id: uuidSchema,
});
export type RevokeShareInput = z.input<typeof revokeShareInputSchema>;
