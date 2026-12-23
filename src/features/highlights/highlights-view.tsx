"use client";

import * as React from "react";
import Link from "next/link";
import {
  Copy,
  Highlighter,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  Search,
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
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { deleteHighlightAction } from "@/features/highlights/actions";
import {
  COLOR_STYLES,
  HighlightDialog,
  type ResourceOption,
} from "@/features/highlights/highlight-dialog";
import type { Highlight } from "@/features/highlights/queries";
import { useLibrary } from "@/features/library/library-provider";
import { fetchWithTimeout, isTimeoutError } from "@/lib/client-request";
import { cn, formatRelativeDate, pluralize } from "@/lib/utils";

const PAGE_SIZE = 20;

export function HighlightsView({
  initialHighlights,
  initialTotal,
  resourceOptions,
}: {
  initialHighlights: Highlight[];
  initialTotal: number;
  resourceOptions: ResourceOption[];
}) {
  const { tags } = useLibrary();
  const [highlights, setHighlights] = React.useState<Highlight[]>(initialHighlights);
  const [total, setTotal] = React.useState(initialTotal);
  const [query, setQuery] = React.useState("");
  const [tagId, setTagId] = React.useState("");
  const [loading, setLoading] = React.useState(false);
  const [dialogOpen, setDialogOpen] = React.useState(false);
  const [editing, setEditing] = React.useState<Highlight | null>(null);
  const [deleteTarget, setDeleteTarget] = React.useState<Highlight | null>(null);
  const [deletePending, setDeletePending] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [retryTarget, setRetryTarget] = React.useState<{
    offset: number;
    replace: boolean;
  } | null>(null);

  const requestSeq = React.useRef(0);
  const lastCriteriaRef = React.useRef<{ q: string; tagId: string }>({ q: "", tagId: "" });

  // Ignore late responses from older searches or after leaving the page.
  React.useEffect(() => {
    return () => {
      requestSeq.current += 1;
    };
  }, []);

  const load = React.useCallback(
    async (options: { offset: number; replace: boolean; q: string; tagId: string }) => {
      const seq = ++requestSeq.current;
      setLoading(true);
      setError(null);
      setRetryTarget(null);
      try {
        const response = await fetchWithTimeout(
          `/api/highlights?${new URLSearchParams({
            q: options.q,
            tag: options.tagId,
            offset: String(options.offset),
            limit: String(PAGE_SIZE),
          }).toString()}`,
          { headers: { Accept: "application/json" } },
          { timeoutMs: 15_000 },
        );
        if (seq !== requestSeq.current) return;
        if (!response.ok) {
          setError("Could not load your highlights. Try again.");
          setRetryTarget({ offset: options.offset, replace: options.replace });
          return;
        }
        const payload = (await response.json()) as {
          ok: boolean;
          error?: string;
          data?: { highlights: Highlight[]; total: number };
        };
        if (seq !== requestSeq.current) return;
        if (!payload.ok || !payload.data) {
          setError(payload.error ?? "Could not load your highlights.");
          setRetryTarget({ offset: options.offset, replace: options.replace });
          return;
        }
        setTotal(payload.data.total);
        setHighlights((current) =>
          options.replace ? payload.data!.highlights : [...current, ...payload.data!.highlights],
        );
      } catch (caught) {
        if (seq !== requestSeq.current) return;
        setError(
          isTimeoutError(caught)
            ? "Loading highlights took too long. Check your connection and try again."
            : "Could not load your highlights. Check your connection and try again.",
        );
        setRetryTarget({ offset: options.offset, replace: options.replace });
      } finally {
        if (seq === requestSeq.current) setLoading(false);
      }
    },
    [],
  );

  React.useEffect(() => {
    const next = { q: query.trim(), tagId };
    if (next.q === lastCriteriaRef.current.q && next.tagId === lastCriteriaRef.current.tagId) {
      return;
    }
    lastCriteriaRef.current = next;
    const handle = window.setTimeout(() => {
      void load({ offset: 0, replace: true, ...next });
    }, 300);
    return () => window.clearTimeout(handle);
  }, [query, tagId, load]);

  const handleSaved = (saved: Highlight) => {
    const exists = highlights.some((item) => item.id === saved.id);
    setHighlights((current) =>
      exists ? current.map((item) => (item.id === saved.id ? saved : item)) : [saved, ...current],
    );
    if (!exists) setTotal((value) => value + 1);
  };

  const copyText = async (highlight: Highlight) => {
    try {
      await navigator.clipboard.writeText(highlight.text);
      toast.success("Highlight copied");
    } catch {
      toast.error("Could not copy. Select the text and copy it manually.");
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    setDeletePending(true);
    try {
      const result = await deleteHighlightAction({ id: deleteTarget.id });
      if (!result.ok) {
        toast.error(result.error ?? "Could not delete the highlight.");
        return;
      }
      setHighlights((current) => current.filter((item) => item.id !== deleteTarget.id));
      setTotal((current) => Math.max(0, current - 1));
      setDeleteTarget(null);
      toast.success("Highlight deleted");
    } catch {
      toast.error("Could not delete the highlight. Check your connection and try again.");
    } finally {
      setDeletePending(false);
    }
  };

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow="Knowledge workspace"
        title="Highlights"
        description="Excerpts you want to remember, with your own notes. Search them or filter by tag."
        actions={
          <Button
            onClick={() => {
              setEditing(null);
              setDialogOpen(true);
            }}
            disabled={resourceOptions.length === 0}
          >
            <Plus />
            New highlight
          </Button>
        }
      />

      <Card className="flex flex-col gap-3 p-4">
        <div className="flex flex-col gap-2 sm:flex-row">
          <div className="relative flex-1">
            <Search
              className="text-muted-foreground pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2"
              aria-hidden
            />
            <Input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search highlighted text and annotations…"
              aria-label="Search highlights"
              className="pl-9"
              maxLength={200}
            />
          </div>
          <div className="sm:w-56">
            <Select
              value={tagId}
              onChange={(event) => setTagId(event.target.value)}
              aria-label="Filter by tag"
            >
              <option value="">All tags</option>
              {tags.map((tag) => (
                <option key={tag.id} value={tag.id}>
                  {tag.name}
                </option>
              ))}
            </Select>
          </div>
        </div>
        <p className="text-muted-foreground text-xs">{pluralize(total, "highlight")}</p>

        {error && (
          <div
            role="alert"
            className="border-destructive/30 bg-destructive/5 flex flex-col gap-2 rounded-lg border p-3 text-xs sm:flex-row sm:items-center sm:justify-between"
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
                onClick={() => void load({ ...retryTarget, q: query.trim(), tagId })}
              >
                <RefreshCw className="size-3.5" />
                Try again
              </Button>
            )}
          </div>
        )}

        {highlights.length === 0 && !error ? (
          <EmptyState
            icon={<Highlighter />}
            title="No highlights yet"
            description="Open a saved resource and add an excerpt, or create one here with your own text."
          />
        ) : highlights.length > 0 ? (
          <ul className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {highlights.map((highlight) => (
              <li
                key={highlight.id}
                className="border-border bg-background/40 flex flex-col gap-2 rounded-xl border p-4"
              >
                <div className="flex items-start gap-2">
                  <span
                    className={cn(
                      "mt-1.5 w-1 shrink-0 self-stretch rounded-full",
                      COLOR_STYLES[highlight.color],
                    )}
                    aria-hidden
                  />
                  <blockquote className="min-w-0 flex-1 text-sm leading-relaxed break-words whitespace-pre-line">
                    {highlight.text}
                  </blockquote>
                </div>

                {highlight.annotation && (
                  <p className="bg-muted/50 rounded-lg px-3 py-2 text-xs leading-relaxed whitespace-pre-line">
                    {highlight.annotation}
                  </p>
                )}

                {highlight.tags.length > 0 && (
                  <ul className="flex flex-wrap gap-1.5">
                    {highlight.tags.map((tag) => (
                      <li key={tag}>
                        <Badge variant="secondary" className="font-normal">
                          #{tag}
                        </Badge>
                      </li>
                    ))}
                  </ul>
                )}

                <div className="text-muted-foreground flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px]">
                  <Link
                    href={`/resources/${highlight.resourceId}`}
                    className="text-primary max-w-full truncate hover:underline"
                  >
                    {highlight.resourceTitle}
                  </Link>
                  <span>{formatRelativeDate(highlight.createdAt)}</span>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  <Button variant="outline" size="sm" onClick={() => void copyText(highlight)}>
                    <Copy />
                    Copy
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      setEditing(highlight);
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
                    onClick={() => setDeleteTarget(highlight)}
                  >
                    <Trash2 />
                    Delete
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        ) : null}

        {highlights.length < total && (
          <Button
            variant="outline"
            size="sm"
            disabled={loading}
            onClick={() =>
              void load({
                offset: highlights.length,
                replace: false,
                q: query.trim(),
                tagId,
              })
            }
          >
            {loading ? <Loader2 className="animate-spin" /> : null}
            Load more highlights
          </Button>
        )}
      </Card>

      <HighlightDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        highlight={editing}
        resourceOptions={resourceOptions}
        onSaved={handleSaved}
      />

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => (open ? null : setDeleteTarget(null))}
        title="Delete this highlight?"
        description="The excerpt and its note will be removed permanently."
        confirmLabel="Delete highlight"
        destructive
        pending={deletePending}
        onConfirm={() => void confirmDelete()}
      />
    </div>
  );
}
