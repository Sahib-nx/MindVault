import { z } from "zod";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const NOTE_SORTS = ["updated", "created", "title"] as const;
export type NoteSort = (typeof NOTE_SORTS)[number];

export const noteIdSchema = z.string().regex(UUID_RE, { error: "Invalid note id." });

export const createNoteInputSchema = z.object({
  title: z.string().trim().max(200, { error: "Keep the title under 200 characters." }).optional(),
  content: z
    .string()
    .max(100_000, { error: "Notes are limited to 100,000 characters." })
    .optional(),
  resourceId: z.string().regex(UUID_RE).nullable().optional(),
  collectionId: z.string().regex(UUID_RE).nullable().optional(),
});
export type CreateNoteInput = z.input<typeof createNoteInputSchema>;

export const updateNoteInputSchema = z.object({
  id: noteIdSchema,
  title: z
    .string()
    .trim()
    .max(200, { error: "Keep the title under 200 characters." })
    .default("Untitled note"),
  content: z.string().max(100_000, { error: "Notes are limited to 100,000 characters." }),
  resourceId: z.string().regex(UUID_RE).nullable().optional(),
  collectionId: z.string().regex(UUID_RE).nullable().optional(),
  /** Updated-at value the client loaded, used for optimistic concurrency. */
  baseUpdatedAt: z.string().min(1).max(64).optional(),
});
export type UpdateNoteInput = z.input<typeof updateNoteInputSchema>;

export const deleteNoteInputSchema = z.object({ id: noteIdSchema });
export const pinNoteInputSchema = z.object({ id: noteIdSchema, pinned: z.boolean() });

export const noteListInputSchema = z.object({
  q: z.string().trim().max(200).optional(),
  sort: z.enum(NOTE_SORTS).optional(),
  resourceId: z.string().regex(UUID_RE).optional(),
  collectionId: z.string().regex(UUID_RE).optional(),
  offset: z.number().int().min(0).max(100_000).optional(),
  limit: z.number().int().min(1).max(50).optional(),
});
export type NoteListInput = z.input<typeof noteListInputSchema>;
