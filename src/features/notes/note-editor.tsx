"use client";

import * as React from "react";
import Link from "next/link";
import {
  Bold,
  Check,
  Eye,
  Heading2,
  Italic,
  Link2,
  List,
  ListOrdered,
  Loader2,
  Pencil,
  Quote,
  RotateCcw,
  Trash2,
  TriangleAlert,
} from "lucide-react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Input, Textarea } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { MarkdownContent } from "@/features/notes/markdown-content";
import { deleteNoteAction, loadNoteAction, updateNoteAction } from "@/features/notes/actions";
import type { Note } from "@/features/notes/queries";
import { cn, formatRelativeDate } from "@/lib/utils";

type SaveState = "saved" | "dirty" | "saving" | "error" | "conflict";

const AUTOSAVE_DELAY_MS = 1200;

function insertAround(
  value: string,
  start: number,
  end: number,
  before: string,
  after: string,
): { value: string; caret: number } {
  const selected = value.slice(start, end);
  const next = `${value.slice(0, start)}${before}${selected}${after}${value.slice(end)}`;
  return { value: next, caret: start + before.length + selected.length };
}

function insertLinePrefix(
  value: string,
  start: number,
  end: number,
  prefix: string,
): { value: string; caret: number } {
  const lineStart = value.lastIndexOf("\n", Math.max(0, start - 1)) + 1;
  const block = value.slice(lineStart, end);
  const prefixed = block
    .split("\n")
    .map((line) => `${prefix}${line}`)
    .join("\n");
  return {
    value: `${value.slice(0, lineStart)}${prefixed}${value.slice(end)}`,
    caret: start + prefix.length,
  };
}

interface ToolbarItem {
  label: string;
  icon: typeof Bold;
  transform: (value: string, start: number, end: number) => { value: string; caret: number };
}

const NOTE_TOOLBAR: ToolbarItem[] = [
  {
    label: "Heading",
    icon: Heading2,
    transform: (value, start, end) => insertLinePrefix(value, start, end, "## "),
  },
  {
    label: "Bold",
    icon: Bold,
    transform: (value, start, end) => insertAround(value, start, end, "**", "**"),
  },
  {
    label: "Italic",
    icon: Italic,
    transform: (value, start, end) => insertAround(value, start, end, "_", "_"),
  },
  {
    label: "Bullet list",
    icon: List,
    transform: (value, start, end) => insertLinePrefix(value, start, end, "- "),
  },
  {
    label: "Numbered list",
    icon: ListOrdered,
    transform: (value, start, end) => insertLinePrefix(value, start, end, "1. "),
  },
  {
    label: "Quote",
    icon: Quote,
    transform: (value, start, end) => insertLinePrefix(value, start, end, "> "),
  },
  {
    label: "Link",
    icon: Link2,
    transform: (value, start, end) =>
      insertAround(value, start, end, "[", "](https://example.com)"),
  },
];

export function NoteEditor({
  note,
  onSaved,
  onDeleted,
}: {
  note: Note;
  onSaved: (note: Note) => void;
  onDeleted: (id: string) => void;
}) {
  const [title, setTitle] = React.useState(note.title);
  const [content, setContent] = React.useState(note.content);
  const [state, setState] = React.useState<SaveState>("saved");
  const [preview, setPreview] = React.useState(false);
  const [deleteOpen, setDeleteOpen] = React.useState(false);
  const [deletePending, setDeletePending] = React.useState(false);

  const baseUpdatedAt = React.useRef(note.updatedAt);
  const inFlight = React.useRef(false);
  const pendingRef = React.useRef(false);
  const conflictRef = React.useRef(false);
  const timerRef = React.useRef<number | null>(null);
  const textareaRef = React.useRef<HTMLTextAreaElement>(null);
  // Autosave timers always read the latest draft, so a keystroke can never be
  // saved one edit behind the textarea.
  const latestRef = React.useRef({ title: note.title, content: note.content });
  const onSavedRef = React.useRef(onSaved);
  const saveRef = React.useRef<() => Promise<void>>(async () => {});
  // Incremented when a reload/delete/unmount invalidates an in-flight save.
  const epochRef = React.useRef(0);

  React.useEffect(() => {
    onSavedRef.current = onSaved;
  }, [onSaved]);

  const clearPendingTimer = React.useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const save = React.useCallback(async () => {
    clearPendingTimer();
    if (inFlight.current) {
      pendingRef.current = true;
      return;
    }
    inFlight.current = true;
    pendingRef.current = false;
    setState("saving");

    const epoch = epochRef.current;
    const snapshot = { ...latestRef.current };
    let saveAgain = false;

    try {
      const result = await updateNoteAction({
        id: note.id,
        title: snapshot.title,
        content: snapshot.content,
        baseUpdatedAt: baseUpdatedAt.current,
      });
      if (epoch !== epochRef.current) return;

      if (result.ok && result.data) {
        baseUpdatedAt.current = result.data.updatedAt;
        onSavedRef.current(result.data);
        const changedSinceSnapshot =
          latestRef.current.title !== snapshot.title ||
          latestRef.current.content !== snapshot.content;
        if (pendingRef.current || changedSinceSnapshot) {
          pendingRef.current = false;
          setState("dirty");
          saveAgain = true;
        } else {
          setState("saved");
        }
        return;
      }

      if (result.code === "conflict" && result.data) {
        conflictRef.current = true;
        pendingRef.current = false;
        setState("conflict");
        toast.error("This note changed elsewhere", {
          description: "Reload it to keep the newer version.",
        });
        return;
      }

      pendingRef.current = false;
      setState("error");
      toast.error("Could not save the note", {
        description: result.error ?? "Your text is still here. Try again.",
      });
    } catch {
      if (epoch !== epochRef.current) return;
      pendingRef.current = false;
      setState("error");
      toast.error("Could not save the note", {
        description: "Your text is still here. Check your connection and try again.",
      });
    } finally {
      inFlight.current = false;
      if (epoch === epochRef.current) {
        if (saveAgain) void saveRef.current();
      } else if (pendingRef.current) {
        // A newer edit arrived after a reload; save it against the fresh base.
        pendingRef.current = false;
        void saveRef.current();
      }
    }
  }, [clearPendingTimer, note.id]);

  React.useEffect(() => {
    saveRef.current = save;
  }, [save]);

  const scheduleSave = React.useCallback(() => {
    if (conflictRef.current) return;
    setState((current) => (current === "conflict" ? current : "dirty"));
    clearPendingTimer();
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      void saveRef.current();
    }, AUTOSAVE_DELAY_MS);
  }, [clearPendingTimer]);

  React.useEffect(() => {
    return () => {
      epochRef.current += 1;
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    };
  }, []);

  React.useEffect(() => {
    if (state !== "dirty" && state !== "saving" && state !== "error") return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [state]);

  const applyToolbar = (
    transform: (value: string, start: number, end: number) => { value: string; caret: number },
  ) => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;
    const result = transform(content, start, end);
    latestRef.current = { ...latestRef.current, content: result.value };
    setContent(result.value);
    scheduleSave();
    window.requestAnimationFrame(() => {
      textarea.focus();
      textarea.setSelectionRange(result.caret, result.caret);
    });
  };

  const reload = async () => {
    clearPendingTimer();
    pendingRef.current = false;
    try {
      const result = await loadNoteAction({ id: note.id });
      if (result.ok && result.data) {
        epochRef.current += 1;
        baseUpdatedAt.current = result.data.updatedAt;
        conflictRef.current = false;
        latestRef.current = { title: result.data.title, content: result.data.content };
        setTitle(result.data.title);
        setContent(result.data.content);
        setState("saved");
        onSavedRef.current(result.data);
        toast.success("Note reloaded");
        return;
      }
      toast.error(result.error ?? "Could not reload the note.");
    } catch {
      toast.error("Could not reload the note. Check your connection and try again.");
    }
  };

  const confirmDelete = async () => {
    clearPendingTimer();
    setDeletePending(true);
    try {
      const result = await deleteNoteAction({ id: note.id });
      if (!result.ok) {
        toast.error(result.error ?? "Could not delete the note.");
        return;
      }
      epochRef.current += 1;
      pendingRef.current = false;
      setDeleteOpen(false);
      toast.success("Note deleted");
      onDeleted(note.id);
    } catch {
      toast.error("Could not delete the note. Check your connection and try again.");
    } finally {
      setDeletePending(false);
    }
  };

  const saveLabel: Record<SaveState, string> = {
    saved: "All changes saved",
    dirty: "Unsaved changes",
    saving: "Saving…",
    error: "Save failed",
    conflict: "Changed elsewhere",
  };

  return (
    <div className="flex min-h-0 flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 flex-col gap-1">
          <Label htmlFor="note-title" className="sr-only">
            Note title
          </Label>
          <Input
            id="note-title"
            value={title}
            maxLength={200}
            onChange={(event) => {
              const value = event.target.value;
              latestRef.current = { ...latestRef.current, title: value };
              setTitle(value);
              scheduleSave();
            }}
            onBlur={() => {
              if (state === "dirty" || state === "error" || pendingRef.current) void save();
            }}
            className="h-auto border-0 bg-transparent px-0 text-lg font-semibold shadow-none focus-visible:ring-0"
            placeholder="Untitled note"
          />
          <div className="text-muted-foreground flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
            <span aria-live="polite" className="flex items-center gap-1.5">
              {state === "saving" && <Loader2 className="size-3 animate-spin" aria-hidden />}
              {state === "saved" && <Check className="size-3 text-emerald-500" aria-hidden />}
              {(state === "error" || state === "conflict") && (
                <TriangleAlert className="text-destructive size-3" aria-hidden />
              )}
              {saveLabel[state]}
            </span>
            <span>Edited {formatRelativeDate(note.updatedAt)}</span>
            {note.resourceId && (
              <Link
                href={`/resources/${note.resourceId}`}
                className="text-primary hover:underline"
                title={note.resourceTitle ?? undefined}
              >
                Attached to {note.resourceTitle ?? "a resource"}
              </Link>
            )}
            {note.pinned && <Badge variant="warning">Pinned</Badge>}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {state === "conflict" && (
            <Button variant="outline" size="sm" onClick={() => void reload()}>
              <RotateCcw />
              Reload
            </Button>
          )}
          <Button
            variant="outline"
            size="sm"
            onClick={() => setPreview((current) => !current)}
            aria-pressed={preview}
          >
            {preview ? <Pencil /> : <Eye />}
            {preview ? "Edit" : "Preview"}
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => void save()}
            disabled={state === "saving" || state === "conflict"}
          >
            Save
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            className="text-destructive hover:text-destructive size-9 sm:size-8"
            aria-label="Delete note"
            onClick={() => setDeleteOpen(true)}
          >
            <Trash2 />
          </Button>
        </div>
      </div>

      {preview ? (
        <div className="border-border bg-background/50 min-h-64 rounded-xl border p-4">
          <MarkdownContent value={content} />
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          <div
            className="border-border bg-muted/40 flex flex-wrap items-center gap-1 rounded-lg border p-1"
            role="toolbar"
            aria-label="Note formatting"
          >
            {NOTE_TOOLBAR.map((item) => (
              <Button
                key={item.label}
                type="button"
                variant="ghost"
                size="icon-sm"
                className="size-9 sm:size-8"
                aria-label={item.label}
                title={item.label}
                onClick={() => applyToolbar(item.transform)}
              >
                <item.icon />
              </Button>
            ))}
            <span className="text-muted-foreground ml-auto hidden px-2 text-[11px] sm:inline">
              Markdown: # heading, **bold**, _italic_, - list, &gt; quote, [text](url)
            </span>
          </div>

          <Label htmlFor="note-content" className="sr-only">
            Note content
          </Label>
          <Textarea
            id="note-content"
            ref={textareaRef}
            value={content}
            rows={16}
            maxLength={100_000}
            placeholder="Write what you want to remember…"
            className={cn("min-h-64 font-mono text-[13px] leading-relaxed")}
            onChange={(event) => {
              const value = event.target.value;
              latestRef.current = { ...latestRef.current, content: value };
              setContent(value);
              scheduleSave();
            }}
            onBlur={() => {
              if (state === "dirty" || state === "error" || pendingRef.current) void save();
            }}
          />
        </div>
      )}

      <ConfirmDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        title="Delete this note?"
        description={`"${title.trim() || "Untitled note"}" will be removed permanently.`}
        confirmLabel="Delete note"
        destructive
        pending={deletePending}
        onConfirm={() => void confirmDelete()}
      />
    </div>
  );
}
