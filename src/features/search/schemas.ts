import { z } from "zod";

import { isValidDateOnly } from "@/features/search/params";
import {
  SEARCH_MODES,
  SEARCH_QUERY_MAX_LENGTH,
  SEARCH_RESOURCE_TYPES,
  SEARCH_SORTS,
  SEARCH_STATUS_FILTERS,
} from "@/features/search/types";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const searchModeSchema = z.enum(SEARCH_MODES);
export const searchSortSchema = z.enum(SEARCH_SORTS);
export const searchStatusFilterSchema = z.enum(SEARCH_STATUS_FILTERS);
export const searchResourceTypeSchema = z.enum(SEARCH_RESOURCE_TYPES);

const idOrAllSchema = z.union([
  z.string().regex(UUID_RE, { error: "Invalid identifier." }),
  z.literal("all"),
]);

const dateOnlySchema = z
  .string()
  .refine(isValidDateOnly, { error: "Use a valid YYYY-MM-DD date." });

const nullableDateSchema = z
  .union([dateOnlySchema, z.null()])
  .optional()
  .transform((value) => value ?? null);

export const searchFiltersSchema = z
  .object({
    type: z.union([searchResourceTypeSchema, z.literal("all")]),
    collectionId: idOrAllSchema,
    tagId: idOrAllSchema,
    favoritesOnly: z.boolean(),
    status: searchStatusFilterSchema,
    sort: searchSortSchema,
    savedFrom: nullableDateSchema,
    savedTo: nullableDateSchema,
  })
  .refine((value) => !value.savedFrom || !value.savedTo || value.savedFrom <= value.savedTo, {
    error: "The start date must be on or before the end date.",
    path: ["savedFrom"],
  });

export const searchInputSchema = z.object({
  query: z
    .string()
    .trim()
    .min(1, { error: "Enter something to search for." })
    .max(SEARCH_QUERY_MAX_LENGTH, {
      error: `Keep searches under ${SEARCH_QUERY_MAX_LENGTH} characters.`,
    }),
  mode: searchModeSchema,
  filters: searchFiltersSchema,
  offset: z.number().int().min(0).max(100000).optional(),
  limit: z.number().int().min(1).max(48).optional(),
});

export type SearchInputParsed = z.infer<typeof searchInputSchema>;
