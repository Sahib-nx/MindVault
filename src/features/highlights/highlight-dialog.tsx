"use client";

import * as React from "react";
import { Loader2, Plus, Save } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input, Textarea } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { createHighlightAction, updateHighlightAction } from "@/features/highlights/actions";
import { HIGHLIGHT_COLORS, type HighlightColor } from "@/features/highlights/schemas";
import type { Highlight } from "@/features/highlights/queries";
import { cn } from "@/lib/utils";

export interface ResourceOption {
  id: string;
  title: string;
}

const COLOR_STYLES: Record<HighlightColor, string> = {
  amber: "bg-amber-400",
  rose: "bg-rose-400",
  sky: "bg-sky-400",
  emerald: "bg-emerald-400",
  violet: "bg-violet-400",
};

export function HighlightDialog({
  open,
  onOpenChange,
  highlight,
  resourceId,
  resourceOptions,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  highlight?: Highlight | null;
  resourceId?: string;
  resourceOptions?: ResourceOption[];
  onSaved?: (highlight: Highlight) => void;
}) {
  const editing = Boolean(highlight);
  const [text, setText] = React.useState(highlight?.text ?? "");
  const [annotation, setAnnotation] = React.useState(highlight?.annotation ?? "");
  const [color, setColor] = React.useState<HighlightColor>(highlight?.color ?? "amber");
  const [tags, setTags] = React.useState((highlight?.tags ?? []).join(", "));
  const [selectedResource, setSelectedResource] = React.useState(
    highlight?.resourceId ?? resourceId ?? resourceOptions?.[0]?.id ?? "",
  );
  const [pending, setPending] = React.useState(false);
  const [formError, setFormError] = React.useState<string | null>(null);

  /* eslint-disable react-hooks/set-state-in-effect */
  React.useEffect(() => {
    if (!open) return;
    setText(highlight?.text ?? "");
    setAnnotation(highlight?.annotation ?? "");
    setColor(highlight?.color ?? "amber");
    setTags((highlight?.tags ?? []).join(", "));
    setSelectedResource(highlight?.resourceId ?? resourceId ?? resourceOptions?.[0]?.id ?? "");
    setFormError(null);
  }, [open, highlight, resourceId, resourceOptions]);
  /* eslint-enable react-hooks/set-state-in-effect */

  const submit = async () => {
    setFormError(null);
    const trimmed = text.trim();
    if (!trimmed) {
      setFormError("Add the text you want to keep.");
      return;
    }
    const targetResource = editing ? highlight?.resourceId : selectedResource;
    if (!targetResource) {
      setFormError("Choose a resource from your library.");
      return;
    }

    setPending(true);
    try {
      const tagList = tags
        .split(",")
        .map((value) => value.trim())
        .filter(Boolean)
        .slice(0, 12);

      const result = highlight
        ? await updateHighlightAction({
            id: highlight.id,
            text: trimmed,
            annotation: annotation.trim(),
            color,
            tags: tagList,
          })
        : await createHighlightAction({
            resourceId: targetResource,
            text: trimmed,
            annotation: annotation.trim(),
            color,
            tags: tagList,
          });

      if (!result.ok || !result.data) {
        setFormError(result.error ?? "Could not save the highlight.");
        toast.error(result.error ?? "Could not save the highlight.");
        return;
      }
      toast.success(editing ? "Highlight updated" : "Highlight saved");
      onSaved?.(result.data);
      onOpenChange(false);
    } catch {
      const message = "Could not save the highlight. Check your connection and try again.";
      setFormError(message);
      toast.error(message);
    } finally {
      setPending(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>{editing ? "Edit highlight" : "New highlight"}</DialogTitle>
          <DialogDescription>
            Keep an excerpt you want to remember. MindVault stores the text you paste; it does not
            read the page or track exact positions.
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-4">
          {!editing && !resourceId && resourceOptions && (
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="highlight-resource">Resource</Label>
              <Select
                id="highlight-resource"
                value={selectedResource}
                onChange={(event) => setSelectedResource(event.target.value)}
              >
                {resourceOptions.length === 0 && <option value="">No resources yet</option>}
                {resourceOptions.map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.title}
                  </option>
                ))}
              </Select>
            </div>
          )}

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="highlight-text">Highlighted text</Label>
            <Textarea
              id="highlight-text"
              rows={4}
              value={text}
              maxLength={5000}
              placeholder="Paste the sentence or paragraph you want to keep…"
              onChange={(event) => setText(event.target.value)}
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="highlight-annotation">
              Your note <span className="text-muted-foreground font-normal">(optional)</span>
            </Label>
            <Textarea
              id="highlight-annotation"
              rows={3}
              value={annotation}
              maxLength={5000}
              placeholder="Why does this matter to you?"
              onChange={(event) => setAnnotation(event.target.value)}
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="highlight-tags">
              Tags <span className="text-muted-foreground font-normal">(comma separated)</span>
            </Label>
            <Input
              id="highlight-tags"
              value={tags}
              maxLength={240}
              placeholder="security, ideas"
              onChange={(event) => setTags(event.target.value)}
            />
          </div>

          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 text-sm font-medium">Colour</legend>
            <div className="flex flex-wrap gap-2">
              {HIGHLIGHT_COLORS.map((option) => (
                <button
                  key={option}
                  type="button"
                  aria-label={`Colour ${option}`}
                  aria-pressed={color === option}
                  onClick={() => setColor(option)}
                  className={cn(
                    "focus-visible:ring-ring flex size-8 cursor-pointer items-center justify-center rounded-full border outline-none focus-visible:ring-2",
                    color === option ? "border-foreground" : "border-border",
                  )}
                >
                  <span className={cn("size-4 rounded-full", COLOR_STYLES[option])} aria-hidden />
                </button>
              ))}
            </div>
          </fieldset>

          {formError && (
            <p role="alert" className="text-destructive text-sm font-medium">
              {formError}
            </p>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={pending}>
            Cancel
          </Button>
          <Button onClick={() => void submit()} disabled={pending}>
            {pending ? <Loader2 className="animate-spin" /> : editing ? <Save /> : <Plus />}
            {editing ? "Save highlight" : "Add highlight"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export { COLOR_STYLES };
