/**
 * Reminder time helpers.
 *
 * Reminders are stored as UTC timestamps plus the timezone the user scheduled
 * them in. Nothing here claims to deliver notifications; it only classifies and
 * formats stored reminder state.
 */

export const REMINDER_STATUSES = ["pending", "completed"] as const;
export type ReminderStatus = (typeof REMINDER_STATUSES)[number];

export type ReminderBucket = "completed" | "overdue" | "upcoming";

export function classifyReminder(
  status: ReminderStatus,
  scheduledAt: string,
  now: Date = new Date(),
): ReminderBucket {
  if (status === "completed") return "completed";
  const scheduled = new Date(scheduledAt);
  if (Number.isNaN(scheduled.getTime())) return "upcoming";
  return scheduled.getTime() < now.getTime() ? "overdue" : "upcoming";
}

const FALLBACK_TIMEZONE = "UTC";

export function isValidTimeZone(timeZone: string): boolean {
  if (typeof timeZone !== "string" || !timeZone.trim()) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone }).format(new Date(0));
    return true;
  } catch {
    return false;
  }
}

/** Offset in minutes for a timezone at a given instant (east of UTC is positive). */
function timeZoneOffsetMinutes(instant: Date, timeZone: string): number {
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hour12: false,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  const parts = new Map(
    formatter
      .formatToParts(instant)
      .filter((part) => part.type !== "literal")
      .map((part) => [part.type, Number(part.value)]),
  );
  const asUtc = Date.UTC(
    parts.get("year") ?? 1970,
    (parts.get("month") ?? 1) - 1,
    parts.get("day") ?? 1,
    parts.get("hour") ?? 0,
    parts.get("minute") ?? 0,
    parts.get("second") ?? 0,
  );
  return (asUtc - instant.getTime()) / 60_000;
}

/**
 * Converts a `datetime-local` value ("2026-12-24T09:30") in a named timezone
 * to an ISO UTC timestamp. Returns null for invalid input.
 */
export function zonedLocalToIso(localValue: string, timeZone: string): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(localValue.trim());
  if (!match) return null;
  const zone = isValidTimeZone(timeZone) ? timeZone : FALLBACK_TIMEZONE;
  const wallClockUtc = Date.UTC(
    Number(match[1]),
    Number(match[2]) - 1,
    Number(match[3]),
    Number(match[4]),
    Number(match[5]),
  );
  if (Number.isNaN(wallClockUtc)) return null;

  // Two passes keep DST transitions correct.
  const firstOffset = timeZoneOffsetMinutes(new Date(wallClockUtc), zone);
  const corrected = wallClockUtc - firstOffset * 60_000;
  const secondOffset = timeZoneOffsetMinutes(new Date(corrected), zone);
  const finalMs = wallClockUtc - secondOffset * 60_000;
  const result = new Date(finalMs);
  return Number.isNaN(result.getTime()) ? null : result.toISOString();
}

/** Formats a stored reminder time in the reminder's own timezone. */
export function formatReminderTime(iso: string, timeZone: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "Unknown time";
  const zone = isValidTimeZone(timeZone) ? timeZone : FALLBACK_TIMEZONE;
  return new Intl.DateTimeFormat("en-US", {
    timeZone: zone,
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(date);
}

/** Value for a `datetime-local` input, rendered in the reminder's timezone. */
export function isoToZonedLocalInput(iso: string, timeZone: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const zone = isValidTimeZone(timeZone) ? timeZone : FALLBACK_TIMEZONE;
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: zone,
    hour12: false,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  })
    .formatToParts(date)
    .filter((part) => part.type !== "literal")
    .reduce<Record<string, string>>((acc, part) => {
      acc[part.type] = part.value;
      return acc;
    }, {});
  const hour = parts.hour === "24" ? "00" : parts.hour;
  return `${parts.year}-${parts.month}-${parts.day}T${hour}:${parts.minute}`;
}

/** Browser timezone with a safe fallback for server-side rendering. */
export function detectTimeZone(): string {
  try {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return isValidTimeZone(zone) ? zone : FALLBACK_TIMEZONE;
  } catch {
    return FALLBACK_TIMEZONE;
  }
}
