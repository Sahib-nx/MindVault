"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowUpRight,
  BellRing,
  CalendarClock,
  Check,
  Highlighter,
  Loader2,
  NotebookPen,
  Pencil,
  Plus,
  Sparkles,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { createNoteAction } from "@/features/notes/actions";
import { markdownPreview } from "@/lib/markdown";
import type { Note } from "@/features/notes/queries";
import { deleteHighlightAction } from "@/features/highlights/actions";
import { COLOR_STYLES, HighlightDialog } from "@/features/highlights/highlight-dialog";
import type { Highlight } from "@/features/highlights/queries";
import { completeReminderAction } from "@/features/reminders/actions";
import { ReminderDialog } from "@/features/reminders/reminder-dialog";
import type { Reminder } from "@/features/reminders/queries";
import type { Recommendation } from "@/features/recommendations/types";
import {
  describeRecommendationExplanation,
  RECOMMENDATION_REASON_LABELS,
} from "@/features/rediscover/labels";
import { formatRelativeDate } from "@/lib/utils";
import { cn } from "@/lib/utils";

export function ResourceKnowledge({
  resourceId,
  resourceTitle,
  notes,
  highlights,
  reminders,
  related,
  storageReady,
}: {
  resourceId: string;
  resourceTitle: string;
  notes: Note[];
  highlights: Highlight[];
  reminders: Reminder[];
  related: Recommendation[];
  storageReady: boolean;
}) {
  const router = useRouter();
  const [creatingNote, setCreatingNote] = React.useState(false);
  const [highlightOpen, setHighlightOpen] = React.useState(false);
  const [editingHighlight, setEditingHighlight] = React.useState<Highlight | null>(null);
  const [pendingHighlight, setPendingHighlight] = React.useState<string | null>(null);
  const [reminderOpen, setReminderOpen] = React.useState(false);
  const [pendingReminder, setPendingReminder] = React.useState<string | null>(null);

  const addNote = async () => {
    if (creatingNote) return;
    setCreatingNote(true);
    try {
      const result = await createNoteAction({ resourceId, title: resourceTitle });
      if (!result.ok || !result.data) {
        toast.error(result.error ?? "Could not create the note.");
        return;
      }
      toast.success("Note added", { description: "Continue writing in Notes." });
      router.refresh();
    } catch {
      toast.error("Could not create the note. Check your connection and try again.");
    } finally {
      setCreatingNote(false);
    }
  };

  const removeHighlight = async (highlight: Highlight) => {
    if (pendingHighlight) return;
    setPendingHighlight(highlight.id);
    try {
      const result = await deleteHighlightAction({ id: highlight.id });
      if (!result.ok) {
        toast.error(result.error ?? "Could not delete the highlight.");
        return;
      }
      toast.success("Highlight deleted");
      router.refresh();
    } catch {
      toast.error("Could not delete the highlight. Check your connection and try again.");
    } finally {
      setPendingHighlight(null);
    }
  };

  const completeReminder = async (reminder: Reminder) => {
    if (pendingReminder) return;
    setPendingReminder(reminder.id);
    try {
      const result = await completeReminderAction({ id: reminder.id });
      if (!result.ok) {
        toast.error(result.error ?? "Could not update the reminder.");
        return;
      }
      toast.success("Reminder completed");
      router.refresh();
    } catch {
      toast.error("Could not update the reminder. Check your connection and try again.");
    } finally {
      setPendingReminder(null);
    }
  };

  if (!storageReady) {
    return (
      <Card className="border-amber-500/30 bg-amber-500/5">
        <CardContent className="p-5">
          <p className="text-sm leading-relaxed text-amber-800 dark:text-amber-200">
            Notes, highlights, reminders and related resources need the Phase 7 migration. Apply it
            in Supabase, then reload this page. The rest of your library keeps working.
          </p>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      <Card>
        <CardHeader className="flex-row items-center justify-between gap-2">
          <CardTitle className="flex items-center gap-2">
            <NotebookPen className="text-muted-foreground size-4" aria-hidden />
            Notes
          </CardTitle>
          <Button
            variant="outline"
            size="sm"
            onClick={() => void addNote()}
            disabled={creatingNote}
          >
            {creatingNote ? <Loader2 className="animate-spin" /> : <Plus />}
            New note
          </Button>
        </CardHeader>
        <CardContent>
          {notes.length === 0 ? (
            <EmptyState
              size="sm"
              icon={<NotebookPen />}
              title="No notes on this resource"
              description="Write what you want to remember about it. Notes autosave."
            />
          ) : (
            <ul className="flex flex-col gap-2">
              {notes.map((note) => (
                <li key={note.id} className="border-border bg-background/40 rounded-lg border p-3">
                  <Link href="/notes" className="text-sm font-medium hover:underline">
                    {note.title}
                  </Link>
                  <p className="text-muted-foreground mt-1 line-clamp-2 text-xs leading-relaxed">
                    {markdownPreview(note.content, 120) || "Empty note"}
                  </p>
                  <p className="text-muted-foreground/80 mt-1 text-[11px]">
                    Edited {formatRelativeDate(note.updatedAt)}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex-row items-center justify-between gap-2">
          <CardTitle className="flex items-center gap-2">
            <Highlighter className="text-muted-foreground size-4" aria-hidden />
            Highlights
          </CardTitle>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setEditingHighlight(null);
              setHighlightOpen(true);
            }}
          >
            <Plus />
            Add highlight
          </Button>
        </CardHeader>
        <CardContent>
          {highlights.length === 0 ? (
            <EmptyState
              size="sm"
              icon={<Highlighter />}
              title="No highlights yet"
              description="Paste an excerpt you want to keep. MindVault stores your text, not page positions."
            />
          ) : (
            <ul className="flex flex-col gap-2">
              {highlights.map((highlight) => (
                <li
                  key={highlight.id}
                  className="border-border bg-background/40 flex flex-col gap-1.5 rounded-lg border p-3"
                >
                  <div className="flex items-start gap-2">
                    <span
                      className={cn(
                        "mt-1 w-1 shrink-0 self-stretch rounded-full",
                        COLOR_STYLES[highlight.color],
                      )}
                      aria-hidden
                    />
                    <p className="text-sm leading-relaxed break-words whitespace-pre-line">
                      {highlight.text}
                    </p>
                  </div>
                  {highlight.annotation && (
                    <p className="bg-muted/50 rounded px-2 py-1.5 text-xs whitespace-pre-line">
                      {highlight.annotation}
                    </p>
                  )}
                  {highlight.tags.length > 0 && (
                    <div className="flex flex-wrap gap-1">
                      {highlight.tags.map((tag) => (
                        <Badge key={tag} variant="secondary" className="font-normal">
                          #{tag}
                        </Badge>
                      ))}
                    </div>
                  )}
                  <div className="flex flex-wrap gap-1">
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        setEditingHighlight(highlight);
                        setHighlightOpen(true);
                      }}
                    >
                      <Pencil />
                      Edit
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="text-destructive hover:text-destructive"
                      disabled={pendingHighlight !== null}
                      onClick={() => void removeHighlight(highlight)}
                    >
                      <Trash2 />
                      Delete
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex-row items-center justify-between gap-2">
          <CardTitle className="flex items-center gap-2">
            <BellRing className="text-muted-foreground size-4" aria-hidden />
            Reminders
          </CardTitle>
          <Button variant="outline" size="sm" onClick={() => setReminderOpen(true)}>
            <Plus />
            Remind me
          </Button>
        </CardHeader>
        <CardContent>
          {reminders.length === 0 ? (
            <EmptyState
              size="sm"
              icon={<CalendarClock />}
              title="No reminders"
              description="Set a reminder to come back to this resource later."
            />
          ) : (
            <ul className="flex flex-col gap-2">
              {reminders.map((reminder) => (
                <li
                  key={reminder.id}
                  className="border-border bg-background/40 flex flex-wrap items-start justify-between gap-2 rounded-lg border p-3"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-medium">{reminder.title}</p>
                    <p className="text-muted-foreground mt-0.5 text-xs">
                      {formatRelativeDate(reminder.scheduledAt)} · {reminder.timezone}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Badge variant={reminder.status === "completed" ? "secondary" : "default"}>
                      {reminder.status === "completed" ? "Completed" : "Pending"}
                    </Badge>
                    {reminder.status !== "completed" && (
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label="Mark reminder complete"
                        disabled={pendingReminder !== null}
                        onClick={() => void completeReminder(reminder)}
                      >
                        <Check />
                      </Button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Sparkles className="text-muted-foreground size-4" aria-hidden />
            Related in your library
          </CardTitle>
          <p className="text-muted-foreground text-xs leading-relaxed">
            Suggestions come from your own resources only. Reasons use your active embedding space
            when available, otherwise shared tags, collections and type.
          </p>
        </CardHeader>
        <CardContent>
          {related.length === 0 ? (
            <EmptyState
              size="sm"
              icon={<Sparkles />}
              title="No related resources yet"
              description="Add tags or collections to this resource, or build more embeddings, and related items appear here."
            />
          ) : (
            <ul className="flex flex-col gap-2">
              {related.map(({ resource, reason, explanation }) => (
                <li
                  key={resource.id}
                  className="border-border bg-background/40 flex items-center justify-between gap-3 rounded-lg border p-3"
                >
                  <div className="min-w-0">
                    <Link
                      href={`/resources/${resource.id}`}
                      className="hover:text-primary line-clamp-2 text-sm font-medium hover:underline"
                    >
                      {resource.title}
                    </Link>
                    <p className="text-muted-foreground mt-0.5 text-[11px] leading-relaxed">
                      {RECOMMENDATION_REASON_LABELS[reason]} ·{" "}
                      {describeRecommendationExplanation(explanation)}
                    </p>
                  </div>
                  <Button variant="ghost" size="icon-sm" asChild aria-label="Open related resource">
                    <Link href={`/resources/${resource.id}`}>
                      <ArrowUpRight />
                    </Link>
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <HighlightDialog
        open={highlightOpen}
        onOpenChange={setHighlightOpen}
        highlight={editingHighlight}
        resourceId={resourceId}
        onSaved={() => router.refresh()}
      />

      <ReminderDialog
        open={reminderOpen}
        onOpenChange={setReminderOpen}
        resourceId={resourceId}
        onSaved={() => router.refresh()}
      />
    </div>
  );
}
