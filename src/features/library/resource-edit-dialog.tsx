"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Loader2, Plus, Save, X } from "lucide-react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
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
import { Switch } from "@/components/ui/switch";
import { updateResourceAction } from "@/features/library/actions";
import { useLibrary } from "@/features/library/library-provider";
import { MAX_TAGS_PER_RESOURCE, normalizeTagName } from "@/features/library/tag-utils";
import { resourceStatusMeta, resourceTypeMeta, resourceTypes } from "@/lib/resource-meta";
import type { Resource, ResourceStatus, ResourceType } from "@/types";

export function ResourceEditDialog({
  resource,
  open,
  onOpenChange,
}: {
  resource: Resource;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const router = useRouter();
  const { collections } = useLibrary();

  const [title, setTitle] = React.useState(resource.title);
  const [description, setDescription] = React.useState(resource.description);
  const [type, setType] = React.useState<ResourceType>(resource.type);
  const [status, setStatus] = React.useState<ResourceStatus>(resource.status);
  const [favorite, setFavorite] = React.useState(resource.favorite);
  const [collectionIds, setCollectionIds] = React.useState<string[]>(resource.collectionIds);
  const [tags, setTags] = React.useState<string[]>(resource.tags);
  const [tagInput, setTagInput] = React.useState("");
  const [pending, setPending] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  /* eslint-disable react-hooks/set-state-in-effect */
  React.useEffect(() => {
    if (!open) return;
    setTitle(resource.title);
    setDescription(resource.description);
    setType(resource.type);
    setStatus(resource.status);
    setFavorite(resource.favorite);
    setCollectionIds(resource.collectionIds);
    setTags(resource.tags);
    setTagInput("");
    setError(null);
    setPending(false);
  }, [open, resource]);
  /* eslint-enable react-hooks/set-state-in-effect */

  const toggleCollection = (id: string) => {
    setCollectionIds((current) =>
      current.includes(id) ? current.filter((item) => item !== id) : [...current, id],
    );
  };

  const addTag = () => {
    const name = normalizeTagName(tagInput);
    if (!name) return;
    if (tags.some((tag) => tag.toLowerCase() === name)) {
      setTagInput("");
      return;
    }
    if (tags.length >= MAX_TAGS_PER_RESOURCE) {
      setError(`Use up to ${MAX_TAGS_PER_RESOURCE} tags on one resource.`);
      return;
    }
    setTags((current) => [...current, name].sort((a, b) => a.localeCompare(b)));
    setTagInput("");
    setError(null);
  };

  const removeTag = (name: string) => {
    setTags((current) => current.filter((tag) => tag !== name));
  };

  const onSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (pending) return;

    // Include a tag that the user typed but did not add with Enter.
    let nextTags = tags;
    const pendingTag = normalizeTagName(tagInput);
    if (pendingTag && !tags.includes(pendingTag) && tags.length < MAX_TAGS_PER_RESOURCE) {
      nextTags = [...tags, pendingTag].sort((a, b) => a.localeCompare(b));
      setTags(nextTags);
      setTagInput("");
    }

    setPending(true);
    setError(null);

    try {
      const result = await updateResourceAction({
        id: resource.id,
        title: title.trim(),
        description: description.trim(),
        type,
        status,
        favorite,
        collectionIds,
        tags: nextTags,
      });

      if (result.ok) {
        toast.success("Resource updated", { description: title.trim() || resource.title });
        onOpenChange(false);
        router.refresh();
      } else {
        const message = result.error ?? "Could not update the resource. Try again.";
        setError(message);
        toast.error(message);
      }
    } catch {
      const message = "Could not update the resource. Check your connection and try again.";
      setError(message);
      toast.error(message);
    } finally {
      setPending(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => (pending ? undefined : onOpenChange(next))}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>Edit resource</DialogTitle>
          <DialogDescription>
            Change details, collections, tags, favorite state and reading status.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="edit-resource-title">Title</Label>
            <Input
              id="edit-resource-title"
              value={title}
              maxLength={500}
              onChange={(event) => setTitle(event.target.value)}
              autoComplete="off"
              placeholder="Leave blank to keep the current title"
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="edit-resource-description">Description</Label>
            <Textarea
              id="edit-resource-description"
              rows={3}
              value={description}
              maxLength={5000}
              onChange={(event) => setDescription(event.target.value)}
              placeholder="A short note about why this is useful."
            />
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="edit-resource-type">Type</Label>
              <Select
                id="edit-resource-type"
                value={type}
                onChange={(event) => setType(event.target.value as ResourceType)}
              >
                {resourceTypes.map((item) => (
                  <option key={item} value={item}>
                    {resourceTypeMeta[item].label}
                  </option>
                ))}
              </Select>
            </div>

            <div className="flex flex-col gap-1.5">
              <Label htmlFor="edit-resource-status">Status</Label>
              <Select
                id="edit-resource-status"
                value={status}
                onChange={(event) => setStatus(event.target.value as ResourceStatus)}
              >
                {(Object.keys(resourceStatusMeta) as ResourceStatus[]).map((item) => (
                  <option key={item} value={item}>
                    {resourceStatusMeta[item].label}
                  </option>
                ))}
              </Select>
            </div>
          </div>

          <label className="border-border bg-background/40 flex cursor-pointer items-center justify-between gap-3 rounded-lg border px-3 py-2.5">
            <span className="min-w-0">
              <span className="block text-sm font-medium">Favorite</span>
              <span className="text-muted-foreground block text-xs">
                Keep this resource in Favorites for quick access.
              </span>
            </span>
            <Switch checked={favorite} onCheckedChange={setFavorite} aria-label="Favorite" />
          </label>

          <fieldset className="flex flex-col gap-2">
            <legend className="text-sm font-medium">Collections</legend>
            {collections.length > 0 ? (
              <div className="border-border bg-background/40 grid max-h-40 gap-1 overflow-y-auto rounded-lg border p-2 sm:grid-cols-2">
                {collections.map((collection) => {
                  const checked = collectionIds.includes(collection.id);
                  return (
                    <label
                      key={collection.id}
                      className="hover:bg-accent/60 flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm"
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleCollection(collection.id)}
                        className="accent-primary size-4 cursor-pointer"
                      />
                      <span className="truncate">{collection.name}</span>
                    </label>
                  );
                })}
              </div>
            ) : (
              <p className="text-muted-foreground text-xs">
                No collections yet. Create one from the Collections page.
              </p>
            )}
          </fieldset>

          <div className="flex flex-col gap-2">
            <Label htmlFor="edit-resource-tags">Tags</Label>
            {tags.length > 0 && (
              <ul className="flex flex-wrap gap-1.5" aria-label="Current tags">
                {tags.map((tag) => (
                  <li key={tag}>
                    <Badge variant="secondary" className="gap-1 pr-1 font-normal">
                      #{tag}
                      <button
                        type="button"
                        aria-label={`Remove tag ${tag}`}
                        onClick={() => removeTag(tag)}
                        className="hover:bg-background/70 focus-visible:ring-ring inline-flex size-4 cursor-pointer items-center justify-center rounded-full outline-none focus-visible:ring-2"
                      >
                        <X className="size-3" aria-hidden />
                      </button>
                    </Badge>
                  </li>
                ))}
              </ul>
            )}
            <div className="flex gap-2">
              <Input
                id="edit-resource-tags"
                value={tagInput}
                onChange={(event) => setTagInput(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    addTag();
                  }
                }}
                placeholder="Add a tag and press Enter"
                autoComplete="off"
                maxLength={50}
              />
              <Button type="button" variant="outline" onClick={addTag} disabled={!tagInput.trim()}>
                <Plus />
                Add
              </Button>
            </div>
            <p className="text-muted-foreground text-xs">
              Tags are lowercase and shared across your resources. Up to {MAX_TAGS_PER_RESOURCE}{" "}
              tags.
            </p>
          </div>

          {error && (
            <p role="alert" className="text-destructive text-sm font-medium">
              {error}
            </p>
          )}

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={pending}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={pending}>
              {pending ? <Loader2 className="animate-spin" /> : <Save />}
              {pending ? "Saving…" : "Save changes"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
