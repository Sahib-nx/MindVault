import { z } from "zod";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const REMINDER_BUCKETS = ["upcoming", "overdue", "completed"] as const;
export type ReminderBucket = (typeof REMINDER_BUCKETS)[number];

export const reminderIdSchema = z.string().regex(UUID_RE, { error: "Invalid reminder id." });

export const createReminderInputSchema = z.object({
  resourceId: z.string().regex(UUID_RE, { error: "Choose a resource from your library." }),
  title: z
    .string()
    .trim()
    .min(1, { error: "Give the reminder a title." })
    .max(200, { error: "Keep the title under 200 characters." }),
  description: z
    .string()
    .trim()
    .max(2000, { error: "Keep the description under 2000 characters." })
    .optional(),
  /** ISO UTC timestamp produced from the local date-time and timezone. */
  scheduledAt: z.iso.datetime({ error: "Choose a valid date and time." }),
  timezone: z
    .string()
    .trim()
    .min(1, { error: "Choose a timezone." })
    .max(64, { error: "That timezone name is too long." }),
});
export type CreateReminderInput = z.input<typeof createReminderInputSchema>;

export const updateReminderInputSchema = createReminderInputSchema.extend({
  id: reminderIdSchema,
});
export type UpdateReminderInput = z.input<typeof updateReminderInputSchema>;

export const reminderIdInputSchema = z.object({ id: reminderIdSchema });

export const reminderListInputSchema = z.object({
  bucket: z.enum(REMINDER_BUCKETS).optional(),
  resourceId: z.string().regex(UUID_RE).optional(),
  offset: z.number().int().min(0).max(100_000).optional(),
  limit: z.number().int().min(1).max(50).optional(),
});
export type ReminderListInput = z.input<typeof reminderListInputSchema>;
