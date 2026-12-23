"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { zodResolver } from "@hookform/resolvers/zod";
import { ClipboardPaste, ExternalLink, Loader2, Plus } from "lucide-react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";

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
import { saveResourceAction } from "@/features/library/actions";
import { useLibrary } from "@/features/library/library-provider";
import { parseTagInput } from "@/features/library/tag-utils";
import { extractFirstUrl } from "@/lib/capture/extract-core";
import { resourceTypeMeta, resourceTypes } from "@/lib/resource-meta";
import { parseResourceUrl } from "@/lib/url";

const saveResourceSchema = z.object({
  url: z
    .string()
    .trim()
    .min(1, { error: "Enter the link you want to save." })
    .superRefine((value, ctx) => {
      const parsed = parseResourceUrl(value);
      if (!parsed.ok) {
        ctx.addIssue({ code: "custom", message: parsed.error });
      }
    }),
  title: z.string().trim().max(200, { error: "Keep the title under 200 characters." }),
  description: z
    .string()
    .trim()
    .max(2000, { error: "Keep the description under 2000 characters." }),
  type: z.enum(["auto", "video", "reel", "article", "pdf", "book", "course"]),
  collectionId: z.string(),
  tags: z.string().trim().max(160, { error: "Keep tags under 160 characters." }),
});

type SaveResourceValues = z.infer<typeof saveResourceSchema>;

function FieldError({ id, message }: { id: string; message?: string }) {
  if (!message) return null;
  return (
    <p id={id} role="alert" className="text-destructive text-xs font-medium">
      {message}
    </p>
  );
}

export function SaveResourceDialog() {
  const router = useRouter();
  const { saveDialogOpen, saveDialogCollectionId, closeSaveDialog, collections } = useLibrary();

  const [submitting, setSubmitting] = React.useState(false);
  const [usedPaste, setUsedPaste] = React.useState(false);
  const [formError, setFormError] = React.useState<string | null>(null);
  const [duplicate, setDuplicate] = React.useState<{
    id: string;
    title: string;
    url: string;
  } | null>(null);

  const defaultValues = React.useMemo<SaveResourceValues>(
    () => ({
      url: "",
      title: "",
      description: "",
      type: "auto",
      collectionId: saveDialogCollectionId ?? "none",
      tags: "",
    }),
    [saveDialogCollectionId],
  );

  const {
    register,
    handleSubmit,
    reset,
    setValue,
    formState: { errors },
  } = useForm<SaveResourceValues>({
    resolver: zodResolver(saveResourceSchema),
    defaultValues,
    mode: "onTouched",
  });

  /* eslint-disable react-hooks/set-state-in-effect */
  React.useEffect(() => {
    if (!saveDialogOpen) return;
    reset(defaultValues);
    setFormError(null);
    setDuplicate(null);
    setSubmitting(false);
    setUsedPaste(false);
  }, [saveDialogOpen, defaultValues, reset]);
  /* eslint-enable react-hooks/set-state-in-effect */

  const applyPastedText = (raw: string): boolean => {
    const extracted = extractFirstUrl(raw);
    if (!extracted) return false;
    setValue("url", extracted, { shouldValidate: true, shouldDirty: true });
    setUsedPaste(true);
    return true;
  };

  const pasteFromClipboard = async () => {
    try {
      const raw = await navigator.clipboard.readText();
      if (!applyPastedText(raw)) {
        toast.error("No link found in the clipboard", {
          description: "Copy a link first, or paste it into the Link field.",
        });
      }
    } catch {
      toast.error("Could not read the clipboard", {
        description: "Paste the link directly into the Link field instead.",
      });
    }
  };

  const onSubmit = async (values: SaveResourceValues) => {
    if (submitting) return;
    setSubmitting(true);
    setFormError(null);
    setDuplicate(null);

    try {
      const result = await saveResourceAction({
        url: values.url,
        title: values.title || undefined,
        description: values.description || undefined,
        type: values.type === "auto" ? undefined : values.type,
        collectionId: values.collectionId === "none" ? null : values.collectionId,
        tags: parseTagInput(values.tags),
        captureSource: usedPaste ? "paste" : "quick_save",
      });

      if (result.ok && result.data) {
        toast.success("Saved to your library", {
          description: `"${result.data.title}" was saved as unread. MindVault extracts safe metadata and organizes it with AI in the background.`,
        });
        closeSaveDialog();
        router.refresh();
        return;
      }

      if (result.code === "duplicate" && result.existing) {
        setDuplicate(result.existing);
        return;
      }
      const message = result.error ?? "Could not save this resource. Try again.";
      setFormError(message);
      toast.error(message);
    } catch {
      const message = "Could not save this resource. Check your connection and try again.";
      setFormError(message);
      toast.error(message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={saveDialogOpen} onOpenChange={(open) => (open ? undefined : closeSaveDialog())}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>Quick save</DialogTitle>
          <DialogDescription>
            Paste a link or share one from another app. MindVault saves it immediately, then safely
            extracts page metadata and organizes it with AI in the background when AI is configured.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit(onSubmit)} noValidate className="flex flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between gap-2">
              <Label htmlFor="save-url">Link</Label>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => void pasteFromClipboard()}
                className="h-7 px-2 text-xs"
              >
                <ClipboardPaste />
                Paste link
              </Button>
            </div>
            <Input
              id="save-url"
              type="url"
              inputMode="url"
              placeholder="https://example.com/useful-article"
              autoComplete="off"
              aria-invalid={Boolean(errors.url)}
              aria-describedby={errors.url ? "save-url-error" : "save-url-hint"}
              onPaste={(event) => {
                const raw = event.clipboardData.getData("text");
                const extracted = extractFirstUrl(raw);
                if (extracted && extracted !== raw.trim()) {
                  event.preventDefault();
                  applyPastedText(raw);
                } else if (extracted) {
                  setUsedPaste(true);
                }
              }}
              {...register("url")}
            />
            <p id="save-url-hint" className="text-muted-foreground text-xs">
              Only a link is required. Pasting a message with a link extracts the link
              automatically.
            </p>
            <FieldError id="save-url-error" message={errors.url?.message} />
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="save-title">
              Title <span className="text-muted-foreground font-normal">(optional)</span>
            </Label>
            <Input
              id="save-title"
              placeholder="What is this resource about?"
              autoComplete="off"
              aria-invalid={Boolean(errors.title)}
              aria-describedby={errors.title ? "save-title-error" : undefined}
              {...register("title")}
            />
            <p id="save-title-hint" className="text-muted-foreground text-xs">
              Leave blank to let MindVault extract or organize a title. A title you type is kept as
              you wrote it.
            </p>
            <FieldError id="save-title-error" message={errors.title?.message} />
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="save-description">
              Description <span className="text-muted-foreground font-normal">(optional)</span>
            </Label>
            <Textarea
              id="save-description"
              rows={2}
              placeholder="A short note about why this is useful."
              aria-invalid={Boolean(errors.description)}
              aria-describedby={errors.description ? "save-description-error" : undefined}
              {...register("description")}
            />
            <FieldError id="save-description-error" message={errors.description?.message} />
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="save-type">Type</Label>
              <Select id="save-type" {...register("type")}>
                <option value="auto">Detect automatically</option>
                {resourceTypes.map((type) => (
                  <option key={type} value={type}>
                    {resourceTypeMeta[type].label}
                  </option>
                ))}
              </Select>
              <FieldError id="save-type-error" message={errors.type?.message} />
            </div>

            <div className="flex flex-col gap-1.5">
              <Label htmlFor="save-collection">Collection</Label>
              <Select id="save-collection" {...register("collectionId")}>
                <option value="none">No collection</option>
                {collections.map((collection) => (
                  <option key={collection.id} value={collection.id}>
                    {collection.name}
                  </option>
                ))}
              </Select>
            </div>
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="save-tags">
              Tags <span className="text-muted-foreground font-normal">(optional)</span>
            </Label>
            <Input
              id="save-tags"
              placeholder="react, css, learning"
              autoComplete="off"
              aria-invalid={Boolean(errors.tags)}
              aria-describedby="save-tags-hint"
              {...register("tags")}
            />
            <p id="save-tags-hint" className="text-muted-foreground text-xs">
              Separate tags with commas. Up to 8 tags. Tags are lowercase and reused across
              resources. Leave blank to let AI suggest tags from your existing ones.
            </p>
            <FieldError id="save-tags-error" message={errors.tags?.message} />
          </div>

          {duplicate && (
            <div
              role="alert"
              className="flex flex-col gap-2 rounded-lg border border-amber-500/30 bg-amber-500/8 p-3 text-xs leading-relaxed text-amber-900 dark:text-amber-100"
            >
              <p className="font-semibold">This link is already in your library.</p>
              <p className="truncate">
                Existing item: <span className="font-medium">{duplicate.title}</span>
              </p>
              <div className="flex flex-wrap gap-2 pt-1">
                <Button size="sm" variant="outline" asChild>
                  <Link href={`/resources/${duplicate.id}`} onClick={closeSaveDialog}>
                    View or edit existing
                  </Link>
                </Button>
                <Button size="sm" variant="ghost" asChild>
                  <a href={duplicate.url} target="_blank" rel="noreferrer noopener">
                    <ExternalLink />
                    Open original
                  </a>
                </Button>
              </div>
            </div>
          )}

          {formError && !duplicate && (
            <p role="alert" className="text-destructive text-sm font-medium">
              {formError}
            </p>
          )}

          <DialogFooter>
            <Button type="button" variant="outline" onClick={closeSaveDialog} disabled={submitting}>
              Cancel
            </Button>
            <Button type="submit" disabled={submitting}>
              {submitting ? <Loader2 className="animate-spin" /> : <Plus />}
              {submitting ? "Saving…" : "Save now"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
