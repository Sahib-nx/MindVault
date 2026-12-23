"use client";

import * as React from "react";
import {
  FilePlus2,
  Loader2,
  NotebookPen,
  Pin,
  PinOff,
  RefreshCw,
  Search,
  TriangleAlert,
} from "lucide-react";
import { toast } from "sonner";

import { PageHeader } from "@/components/shared/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { NoteEditor } from "@/features/notes/note-editor";
import { createNoteAction, listNotesAction, setNotePinnedAction } from "@/features/notes/actions";
import type { Note } from "@/features/notes/queries";
import type { NoteSort } from "@/features/notes/schemas";
import { markdownPreview } from "@/lib/markdown";
import { cn, formatRelativeDate, pluralize } from "@/lib/utils";

const PAGE_SIZE = 20;

export function NotesView({
  initialNotes,
  initialTotal,
}: {
  initialNotes: Note[];
  initialTotal: number;
}) {
  const [notes, setNotes] = React.useState<Note[]>(initialNotes);
  const [total, setTotal] = React.useState(initialTotal);
  const [selectedId, setSelectedId] = React.useState<string | null>(initialNotes[0]?.id ?? null);
  const [query, setQuery] = React.useState("");
  const [sort, setSort] = React.useState<NoteSort>("updated");
  const [loading, setLoading] = React.useState(false);
  const [creating, setCreating] = React.useState(false);
  const [pinPendingId, setPinPendingId] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [retryTarget, setRetryTarget] = React.useState<{
    offset: number;
    replace: boolean;
  } | null>(null);

  const selected = notes.find((note) => note.id === selectedId) ?? null;
  const requestSeq = React.useRef(0);
  const lastCriteriaRef = React.useRef<{ q: string; sort: NoteSort }>({
    q: "",
    sort: "updated",
  });
  const editorRef = React.useRef<HTMLDivElement>(null);

  // Ignore late responses from older searches or after leaving the page.
  React.useEffect(() => {
    return () => {
      requestSeq.current += 1;
    };
  }, []);

  const load = React.useCallback(
    async (options: { offset: number; replace: boolean; q: string; sort: NoteSort }) => {
      const seq = ++requestSeq.current;
      setLoading(true);
      setError(null);
      setRetryTarget(null);
      try {
        const result = await listNotesAction({
          q: options.q || undefined,
          sort: options.sort,
          offset: options.offset,
          limit: PAGE_SIZE,
        });
        if (seq !== requestSeq.current) return;
        if (!result.ok || !result.data) {
          setError(result.error ?? "Could not load your notes.");
          setRetryTarget({ offset: options.offset, replace: options.replace });
          return;
        }
        setTotal(result.data.total);
        setNotes((current) =>
          options.replace ? result.data!.notes : [...current, ...result.data!.notes],
        );
        if (options.replace) {
          setSelectedId((current) =>
            current && result.data!.notes.some((note) => note.id === current)
              ? current
              : (result.data!.notes[0]?.id ?? null),
          );
        }
      } catch {
        if (seq === requestSeq.current) {
          setError("Could not reach your notes. Check your connection and try again.");
          setRetryTarget({ offset: options.offset, replace: options.replace });
        }
      } finally {
        if (seq === requestSeq.current) setLoading(false);
      }
    },
    [],
  );

  // On a phone the editor sits below the list. Bring it into view after a
  // note is picked so the user does not have to scroll to find it.
  const selectNote = (id: string) => {
    setSelectedId(id);
    if (window.matchMedia?.("(max-width: 1023px)").matches) {
      window.requestAnimationFrame(() => {
        const reduceMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
        editorRef.current?.scrollIntoView({
          block: "start",
          behavior: reduceMotion ? "auto" : "smooth",
        });
      });
    }
  };

  // Debounced server-side search; the full library is never loaded. The first
  // render already has the server-provided page, so only changed criteria
  // trigger a request (this also stays correct under StrictMode double effects).
  React.useEffect(() => {
    const next = { q: query.trim(), sort };
    if (next.q === lastCriteriaRef.current.q && next.sort === lastCriteriaRef.current.sort) {
      return;
    }
    lastCriteriaRef.current = next;
    const handle = window.setTimeout(() => {
      void load({ offset: 0, replace: true, ...next });
    }, 300);
    return () => window.clearTimeout(handle);
  }, [query, sort, load]);

  const createNote = async () => {
    setCreating(true);
    try {
      const result = await createNoteAction({});
      if (!result.ok || !result.data) {
        toast.error(result.error ?? "Could not create the note.");
        return;
      }
      const created = result.data;
      setNotes((current) => [created, ...current.filter((note) => note.id !== created.id)]);
      setTotal((current) => current + 1);
      setSelectedId(created.id);
      setError(null);
      setRetryTarget(null);
      if (query.trim()) setQuery("");
      toast.success("Note created");
    } catch {
      toast.error("Could not create the note. Check your connection and try again.");
    } finally {
      setCreating(false);
    }
  };

  const handleSaved = React.useCallback((updated: Note) => {
    setNotes((current) => current.map((note) => (note.id === updated.id ? updated : note)));
  }, []);

  const handleDeleted = (id: string) => {
    const remaining = notes.filter((note) => note.id !== id);
    setNotes(remaining);
    setTotal((current) => Math.max(0, current - 1));
    setSelectedId((current) => (current === id ? (remaining[0]?.id ?? null) : current));
  };

  const togglePin = async (note: Note) => {
    if (pinPendingId) return;
    setPinPendingId(note.id);
    try {
      const result = await setNotePinnedAction({ id: note.id, pinned: !note.pinned });
      if (!result.ok || !result.data) {
        toast.error(result.error ?? "Could not update the note.");
        return;
      }
      handleSaved(result.data);
      toast.success(result.data.pinned ? "Note pinned" : "Note unpinned");
    } catch {
      toast.error("Could not update the note. Check your connection and try again.");
    } finally {
      setPinPendingId(null);
    }
  };

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow="Knowledge workspace"
        title="Notes"
        description="Capture your own thoughts, attach them to saved resources and find them again with search."
        actions={
          <Button onClick={() => void createNote()} disabled={creating}>
            {creating ? <Loader2 className="animate-spin" /> : <FilePlus2 />}
            New note
          </Button>
        }
      />

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[340px_minmax(0,1fr)]">
        <Card className="flex min-h-0 flex-col gap-3 p-4">
          <div className="flex flex-col gap-2">
            <div className="relative">
              <Search
                className="text-muted-foreground pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2"
                aria-hidden
              />
              <Input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search notes…"
                aria-label="Search notes"
                className="pl-9"
                maxLength={200}
              />
            </div>
            <div className="flex items-center justify-between gap-2">
              <p className="text-muted-foreground text-xs">
                {pluralize(total, "note")}
                {loading && <Loader2 className="ml-2 inline size-3 animate-spin" aria-hidden />}
              </p>
              <Select
                value={sort}
                onChange={(event) => setSort(event.target.value as NoteSort)}
                aria-label="Sort notes"
                className="h-8 w-auto text-xs"
              >
                <option value="updated">Last edited</option>
                <option value="created">Newest</option>
                <option value="title">Title</option>
              </Select>
            </div>
          </div>

          <div className="border-border max-h-[45dvh] min-h-0 overflow-y-auto border-t pt-2 lg:max-h-[calc(100dvh-19rem)] lg:flex-1">
            {error && (
              <div
                role="alert"
                className="border-destructive/30 bg-destructive/5 mb-2 flex flex-col gap-2 rounded-lg border p-2.5 text-xs sm:flex-row sm:items-center sm:justify-between"
              >
                <p className="text-destructive flex items-start gap-1.5 font-medium">
                  <TriangleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                  <span>{error}</span>
                </p>
                {retryTarget && (
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-8 w-fit shrink-0"
                    onClick={() => void load({ ...retryTarget, q: query.trim(), sort })}
                  >
                    <RefreshCw className="size-3.5" />
                    Try again
                  </Button>
                )}
              </div>
            )}

            {notes.length === 0 && !error ? (
              <EmptyState
                size="sm"
                icon={<NotebookPen />}
                title={query.trim() ? "No notes match" : "No notes yet"}
                description={
                  query.trim()
                    ? "Try different words, or clear the search."
                    : "Create a note to keep ideas next to your saved resources."
                }
              />
            ) : notes.length > 0 ? (
              <ul className="flex flex-col gap-1.5">
                {notes.map((note) => {
                  const active = note.id === selectedId;
                  return (
                    <li key={note.id}>
                      <div
                        className={cn(
                          "border-border flex items-start gap-1 rounded-lg border transition-colors",
                          active ? "bg-accent" : "hover:bg-accent/50",
                        )}
                      >
                        <button
                          type="button"
                          onClick={() => selectNote(note.id)}
                          aria-current={active ? "true" : undefined}
                          className="focus-visible:ring-ring min-w-0 flex-1 cursor-pointer rounded-lg px-3 py-2.5 text-left outline-none focus-visible:ring-2"
                        >
                          <span className="flex items-center gap-1.5">
                            {note.pinned && <Pin className="size-3 shrink-0" aria-hidden />}
                            <span className="truncate text-sm font-medium">{note.title}</span>
                          </span>
                          <span className="text-muted-foreground mt-0.5 line-clamp-2 block text-xs leading-snug">
                            {markdownPreview(note.content, 90) || "Empty note"}
                          </span>
                          <span className="text-muted-foreground/80 mt-1 flex flex-wrap items-center gap-1.5 text-[11px]">
                            {formatRelativeDate(note.updatedAt)}
                            {note.resourceTitle && (
                              <Badge
                                variant="secondary"
                                className="max-w-full truncate font-normal"
                              >
                                {note.resourceTitle}
                              </Badge>
                            )}
                          </span>
                        </button>
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          className="m-1 shrink-0"
                          aria-label={note.pinned ? "Unpin note" : "Pin note"}
                          disabled={pinPendingId !== null}
                          onClick={() => void togglePin(note)}
                        >
                          {note.pinned ? <PinOff /> : <Pin />}
                        </Button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            ) : null}

            {notes.length < total && (
              <Button
                variant="outline"
                size="sm"
                className="mt-3 w-full"
                disabled={loading}
                onClick={() =>
                  void load({ offset: notes.length, replace: false, q: query.trim(), sort })
                }
              >
                {loading ? <Loader2 className="animate-spin" /> : null}
                Load more notes
              </Button>
            )}
          </div>
        </Card>

        <div ref={editorRef} className="min-w-0 scroll-mt-20">
          <Card className="min-w-0 p-4 sm:p-5">
            {selected ? (
              <NoteEditor
                key={selected.id}
                note={selected}
                onSaved={handleSaved}
                onDeleted={handleDeleted}
              />
            ) : (
              <EmptyState
                icon={<NotebookPen />}
                title="Select or create a note"
                description="Notes autosave as you type. You can also open a resource and write a note attached to it."
                action={
                  <Button onClick={() => void createNote()} disabled={creating}>
                    <FilePlus2 />
                    New note
                  </Button>
                }
              />
            )}
          </Card>
        </div>
      </div>
    </div>
  );
}
