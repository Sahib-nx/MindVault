import { z } from "zod";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const HIGHLIGHT_COLORS = ["amber", "rose", "sky", "emerald", "violet"] as const;
export type HighlightColor = (typeof HIGHLIGHT_COLORS)[number];

export const highlightColorSchema = z.enum(HIGHLIGHT_COLORS);

export const createHighlightInputSchema = z.object({
  resourceId: z.string().regex(UUID_RE, { error: "Invalid resource id." }),
  text: z
    .string()
    .trim()
    .min(1, { error: "Add the text you want to keep." })
    .max(5000, { error: "Keep the excerpt under 5000 characters." }),
  annotation: z
    .string()
    .trim()
    .max(5000, { error: "Keep the annotation under 5000 characters." })
    .optional(),
  color: highlightColorSchema.optional(),
  tags: z.array(z.string().max(120)).max(12).optional(),
});
export type CreateHighlightInput = z.input<typeof createHighlightInputSchema>;

export const updateHighlightInputSchema = z.object({
  id: z.string().regex(UUID_RE, { error: "Invalid highlight id." }),
  text: z
    .string()
    .trim()
    .min(1, { error: "Add the text you want to keep." })
    .max(5000, { error: "Keep the excerpt under 5000 characters." }),
  annotation: z
    .string()
    .trim()
    .max(5000, { error: "Keep the annotation under 5000 characters." })
    .optional(),
  color: highlightColorSchema,
  tags: z.array(z.string().max(120)).max(12).default([]),
});
export type UpdateHighlightInput = z.input<typeof updateHighlightInputSchema>;

export const highlightIdInputSchema = z.object({
  id: z.string().regex(UUID_RE, { error: "Invalid highlight id." }),
});

export const highlightListInputSchema = z.object({
  q: z.string().trim().max(200).optional(),
  resourceId: z.string().regex(UUID_RE).optional(),
  tagId: z.string().regex(UUID_RE).optional(),
  offset: z.number().int().min(0).max(100_000).optional(),
  limit: z.number().int().min(1).max(50).optional(),
});
export type HighlightListInput = z.input<typeof highlightListInputSchema>;
