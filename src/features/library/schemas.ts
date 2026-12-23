import { z } from "zod";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const resourceTypeSchema = z.enum(["video", "reel", "article", "pdf", "book", "course"]);
export const resourceStatusSchema = z.enum(["unread", "learning", "completed", "archived"]);
export const captureSourceSchema = z.enum(["manual", "quick_save", "share_target", "paste"]);
export const collectionIconSchema = z.enum([
  "code",
  "sparkles",
  "lightbulb",
  "palette",
  "book",
  "briefcase",
  "video",
  "brain",
]);
export const collectionColorSchema = z.enum([
  "indigo",
  "violet",
  "emerald",
  "amber",
  "rose",
  "sky",
]);

const uuidSchema = z.string().regex(UUID_RE, { error: "Invalid identifier." });
const nullableUuid = uuidSchema.nullable();

export const saveResourceInputSchema = z.object({
  url: z.string().trim().min(1, { error: "Enter the link you want to save." }).max(2048),
  title: z.string().trim().max(500, { error: "Keep the title under 500 characters." }).optional(),
  description: z
    .string()
    .trim()
    .max(5000, { error: "Keep the description under 5000 characters." })
    .optional(),
  type: resourceTypeSchema.optional(),
  collectionId: nullableUuid.optional(),
  tags: z.array(z.string().max(120)).max(24).optional(),
  captureSource: captureSourceSchema.optional(),
});
export type SaveResourceInput = z.input<typeof saveResourceInputSchema>;

export const updateResourceInputSchema = z.object({
  id: uuidSchema,
  title: z.string().trim().max(500, { error: "Keep the title under 500 characters." }),
  description: z
    .string()
    .trim()
    .max(5000, { error: "Keep the description under 5000 characters." }),
  type: resourceTypeSchema,
  status: resourceStatusSchema,
  favorite: z.boolean().optional(),
  collectionIds: z.array(uuidSchema).max(20).default([]),
  tags: z.array(z.string().max(120)).max(24).default([]),
});
export type UpdateResourceInput = z.input<typeof updateResourceInputSchema>;

export const toggleFavoriteInputSchema = z.object({
  id: uuidSchema,
  favorite: z.boolean(),
});

export const setStatusInputSchema = z.object({
  id: uuidSchema,
  status: resourceStatusSchema,
});

export const resourceIdInputSchema = z.object({ id: uuidSchema });

export const createCollectionInputSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, { error: "Enter a name for the collection." })
    .max(80, { error: "Keep the name under 80 characters." }),
  description: z
    .string()
    .trim()
    .max(500, { error: "Keep the description under 500 characters." })
    .optional(),
  icon: collectionIconSchema.optional(),
  color: collectionColorSchema.optional(),
  parentId: nullableUuid.optional(),
});
export type CreateCollectionInput = z.input<typeof createCollectionInputSchema>;

export const updateCollectionInputSchema = z.object({
  id: uuidSchema,
  name: z
    .string()
    .trim()
    .min(1, { error: "Enter a name for the collection." })
    .max(80, { error: "Keep the name under 80 characters." }),
  description: z
    .string()
    .trim()
    .max(500, { error: "Keep the description under 500 characters." })
    .optional(),
  parentId: nullableUuid.optional(),
});
export type UpdateCollectionInput = z.input<typeof updateCollectionInputSchema>;

export const collectionIdInputSchema = z.object({ id: uuidSchema });

export const resourceFiltersSchema = z.object({
  preset: z
    .enum(["all", "recent", "favorites", "unread", "learning", "completed", "archive"])
    .optional(),
  collectionId: nullableUuid.optional(),
  text: z.string().max(200).optional(),
  type: resourceTypeSchema.or(z.literal("all")).optional(),
  tagId: nullableUuid.optional(),
  favoritesOnly: z.boolean().optional(),
  status: z.enum(["active", "unread", "learning", "completed", "archived", "all"]).optional(),
  sort: z.enum(["newest", "oldest", "updated", "title"]).optional(),
});

export const resourceListInputSchema = z.object({
  filters: resourceFiltersSchema.default({}),
  offset: z.number().int().min(0).max(100000).optional(),
  limit: z.number().int().min(1).max(48).optional(),
});

export function isUuid(value: string): boolean {
  return UUID_RE.test(value);
}
