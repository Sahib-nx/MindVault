"use client";

import * as React from "react";
import Link from "next/link";
import {
  BellRing,
  CalendarClock,
  Check,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Trash2,
  TriangleAlert,
} from "lucide-react";
import { toast } from "sonner";

import { PageHeader } from "@/components/shared/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { ResourceOption } from "@/features/highlights/highlight-dialog";
import {
  completeReminderAction,
  deleteReminderAction,
  reopenReminderAction,
} from "@/features/reminders/actions";
import { ReminderDialog } from "@/features/reminders/reminder-dialog";
import type { Reminder, ReminderListResult } from "@/features/reminders/queries";
import type { ReminderBucket } from "@/features/reminders/schemas";
import { fetchWithTimeout, isTimeoutError } from "@/lib/client-request";
import { formatReminderTime } from "@/lib/reminder-time";
import { formatRelativeDate } from "@/lib/utils";

const BUCKET_LABELS: Record<ReminderBucket, string> = {
  upcoming: "Upcoming",
  overdue: "Overdue",
  completed: "Completed",
};

export function RemindersView({
  initial,
  resourceOptions,
}: {
  initial: ReminderListResult;
  resourceOptions: ResourceOption[];
}) {
  const [bucket, setBucket] = React.useState<ReminderBucket>("upcoming");
  const [loadedBucket, setLoadedBucket] = React.useState<ReminderBucket>("upcoming");
  const [data, setData] = React.useState<ReminderListResult>(initial);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [pendingId, setPendingId] = React.useState<string | null>(null);
  const [dialogOpen, setDialogOpen] = React.useState(false);
  const [editing, setEditing] = React.useState<Reminder | null>(null);
  const [deleteTarget, setDeleteTarget] = React.useState<Reminder | null>(null);
  const [deletePending, setDeletePending] = React.useState(false);

  const requestSeq = React.useRef(0);

  // Ignore late responses from an older bucket or after leaving the page.
  React.useEffect(() => {
    return () => {
      requestSeq.current += 1;
    };
  }, []);

  const refresh = React.useCallback(async (nextBucket: ReminderBucket) => {
    const seq = ++requestSeq.current;
    setLoading(true);
    setError(null);
    try {
      const response = await fetchWithTimeout(
        `/api/reminders?bucket=${nextBucket}`,
        { headers: { Accept: "application/json" } },
        { timeoutMs: 15_000 },
      );
      if (seq !== requestSeq.current) return;
      if (!response.ok) {
        setError("Could not load reminders. Try again.");
        return;
      }
      const payload = (await response.json()) as {
        ok: boolean;
        error?: string;
        data?: ReminderListResult;
      };
      if (seq !== requestSeq.current) return;
      if (!payload.ok || !payload.data) {
        setError(payload.error ?? "Could not load reminders. Try again.");
        return;
      }
      setData(payload.data);
      setLoadedBucket(nextBucket);
    } catch (caught) {
      if (seq !== requestSeq.current) return;
      setError(
        isTimeoutError(caught)
          ? "Loading reminders took too long. Check your connection and try again."
          : "Could not load reminders. Check your connection and try again.",
      );
    } finally {
      if (seq === requestSeq.current) setLoading(false);
    }
  }, []);

  const changeBucket = (next: string) => {
    const value = next as ReminderBucket;
    setBucket(value);
    void refresh(value);
  };

  const onSaved = () => {
    void refresh(bucket);
  };

  const complete = async (reminder: Reminder) => {
    if (pendingId) return;
    setPendingId(reminder.id);
    try {
      const result = await completeReminderAction({ id: reminder.id });
      if (!result.ok) {
        toast.error(result.error ?? "Could not update the reminder.");
        return;
      }
      toast.success("Reminder completed");
      void refresh(bucket);
    } catch {
      toast.error("Could not update the reminder. Check your connection and try again.");
    } finally {
      setPendingId(null);
    }
  };

  const reopen = async (reminder: Reminder) => {
    if (pendingId) return;
    setPendingId(reminder.id);
    try {
      const result = await reopenReminderAction({ id: reminder.id });
      if (!result.ok) {
        toast.error(result.error ?? "Could not update the reminder.");
        return;
      }
      toast.success("Reminder reopened");
      void refresh(bucket);
    } catch {
      toast.error("Could not update the reminder. Check your connection and try again.");
    } finally {
      setPendingId(null);
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    setDeletePending(true);
    try {
      const result = await deleteReminderAction({ id: deleteTarget.id });
      if (!result.ok) {
        toast.error(result.error ?? "Could not delete the reminder.");
        return;
      }
      setDeleteTarget(null);
      toast.success("Reminder deleted");
      void refresh(bucket);
    } catch {
      toast.error("Could not delete the reminder. Check your connection and try again.");
    } finally {
      setDeletePending(false);
    }
  };

  const count = data.counts[bucket];
  const showData = loadedBucket === bucket;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow="Knowledge workspace"
        title="Reminders"
        description="Schedule when you want to come back to a saved resource. Reminders are shown here in MindVault."
        actions={
          <Button
            onClick={() => {
              setEditing(null);
              setDialogOpen(true);
            }}
            disabled={resourceOptions.length === 0}
          >
            <Plus />
            New reminder
          </Button>
        }
      />

      <Tabs value={bucket} onValueChange={changeBucket}>
        <TabsList>
          {(["upcoming", "overdue", "completed"] as ReminderBucket[]).map((value) => (
            <TabsTrigger key={value} value={value}>
              {BUCKET_LABELS[value]}
              <Badge
                variant={value === "overdue" && data.counts.overdue > 0 ? "warning" : "secondary"}
              >
                {data.counts[value]}
              </Badge>
            </TabsTrigger>
          ))}
        </TabsList>

        {(["upcoming", "overdue", "completed"] as ReminderBucket[]).map((value) => (
          <TabsContent key={value} value={value}>
            <Card className="flex flex-col gap-3 p-4">
              {loading && (
                <p className="text-muted-foreground flex items-center gap-2 text-xs">
                  <Loader2 className="size-3 animate-spin" aria-hidden />
                  Loading reminders…
                </p>
              )}

              {error && (
                <div
                  role="alert"
                  className="border-destructive/30 bg-destructive/5 flex flex-col gap-2 rounded-lg border p-3 text-xs sm:flex-row sm:items-center sm:justify-between"
                >
                  <p className="text-destructive flex items-start gap-1.5 font-medium">
                    <TriangleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                    <span>{error}</span>
                  </p>
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-8 w-fit shrink-0"
                    onClick={() => void refresh(bucket)}
                  >
                    <RefreshCw className="size-3.5" />
                    Try again
                  </Button>
                </div>
              )}

              {!loading && !error && showData && data.reminders.length === 0 && (
                <EmptyState
                  icon={<BellRing />}
                  title={
                    value === "completed"
                      ? "No completed reminders"
                      : value === "overdue"
                        ? "Nothing overdue"
                        : "No upcoming reminders"
                  }
                  description={
                    value === "upcoming"
                      ? "Set a reminder on a saved resource and it will appear here."
                      : value === "overdue"
                        ? "Reminders you did not complete in time show up here."
                        : "Completed reminders are kept for your history."
                  }
                />
              )}

              {showData && data.reminders.length > 0 && (
                <ul className="flex flex-col gap-2">
                  {data.reminders.map((reminder) => (
                    <li
                      key={reminder.id}
                      className="border-border bg-background/40 flex flex-col gap-2 rounded-xl border p-4"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-sm font-semibold">{reminder.title}</p>
                          <p className="text-muted-foreground mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                            <CalendarClock className="size-3" aria-hidden />
                            {formatReminderTime(reminder.scheduledAt, reminder.timezone)}
                            <span className="text-muted-foreground/70">({reminder.timezone})</span>
                          </p>
                        </div>
                        <Badge
                          variant={
                            reminder.status === "completed"
                              ? "secondary"
                              : value === "overdue"
                                ? "warning"
                                : "default"
                          }
                        >
                          {reminder.status === "completed" ? "Completed" : BUCKET_LABELS[value]}
                        </Badge>
                      </div>

                      {reminder.description && (
                        <p className="text-sm leading-relaxed whitespace-pre-line">
                          {reminder.description}
                        </p>
                      )}

                      <div className="text-muted-foreground flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px]">
                        <Link
                          href={`/resources/${reminder.resourceId}`}
                          className="text-primary max-w-full truncate hover:underline"
                        >
                          {reminder.resourceTitle}
                        </Link>
                        <span>Created {formatRelativeDate(reminder.createdAt)}</span>
                        {reminder.completedAt && (
                          <span>Completed {formatRelativeDate(reminder.completedAt)}</span>
                        )}
                      </div>

                      <div className="flex flex-wrap gap-1.5">
                        {reminder.status === "completed" ? (
                          <Button
                            variant="outline"
                            size="sm"
                            disabled={pendingId !== null}
                            onClick={() => void reopen(reminder)}
                          >
                            <RotateCcw />
                            Reopen
                          </Button>
                        ) : (
                          <Button
                            variant="outline"
                            size="sm"
                            disabled={pendingId !== null}
                            onClick={() => void complete(reminder)}
                          >
                            <Check />
                            Mark complete
                          </Button>
                        )}
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => {
                            setEditing(reminder);
                            setDialogOpen(true);
                          }}
                        >
                          <Pencil />
                          Edit
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          className="text-destructive hover:text-destructive"
                          onClick={() => setDeleteTarget(reminder)}
                        >
                          <Trash2 />
                          Delete
                        </Button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </TabsContent>
        ))}
      </Tabs>

      <ReminderDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        reminder={editing}
        resourceOptions={resourceOptions}
        onSaved={onSaved}
      />

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => (open ? null : setDeleteTarget(null))}
        title="Delete this reminder?"
        description="The reminder will be removed. The resource itself stays in your library."
        confirmLabel="Delete reminder"
        destructive
        pending={deletePending}
        onConfirm={() => void confirmDelete()}
      />

      {showData && (
        <p className="text-muted-foreground text-xs">
          Showing {data.reminders.length} of {count} {BUCKET_LABELS[bucket].toLowerCase()}{" "}
          reminders. MindVault does not send email or browser push notifications for reminders.
        </p>
      )}
    </div>
  );
}
