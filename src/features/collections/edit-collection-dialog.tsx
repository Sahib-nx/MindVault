"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { zodResolver } from "@hookform/resolvers/zod";
import { Loader2, Save } from "lucide-react";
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
import { updateCollectionAction } from "@/features/library/actions";
import { useLibrary } from "@/features/library/library-provider";
import type { Collection } from "@/types";

const editCollectionSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, { error: "Enter a name for the collection." })
    .max(60, { error: "Keep the name under 60 characters." }),
  description: z.string().trim().max(300, { error: "Keep the description under 300 characters." }),
  parentId: z.string(),
});

type EditCollectionValues = z.infer<typeof editCollectionSchema>;

/** Returns the ids of all collections below the given collection. */
function getDescendantIds(collections: Collection[], rootId: string): Set<string> {
  const result = new Set<string>();
  let changed = true;
  while (changed) {
    changed = false;
    for (const collection of collections) {
      if (!collection.parentId) continue;
      if (collection.parentId === rootId || result.has(collection.parentId)) {
        if (!result.has(collection.id)) {
          result.add(collection.id);
          changed = true;
        }
      }
    }
  }
  return result;
}

export function EditCollectionDialog({
  collection,
  open,
  onOpenChange,
}: {
  collection: Collection;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const router = useRouter();
  const { collections } = useLibrary();
  const [formError, setFormError] = React.useState<string | null>(null);

  const excluded = React.useMemo(() => {
    const set = getDescendantIds(collections, collection.id);
    set.add(collection.id);
    return set;
  }, [collections, collection.id]);

  const parentOptions = collections.filter((item) => !excluded.has(item.id));

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<EditCollectionValues>({
    resolver: zodResolver(editCollectionSchema),
    defaultValues: {
      name: collection.name,
      description: collection.description,
      parentId: collection.parentId ?? "none",
    },
    mode: "onTouched",
  });

  /* eslint-disable react-hooks/set-state-in-effect */
  React.useEffect(() => {
    if (!open) return;
    reset({
      name: collection.name,
      description: collection.description,
      parentId: collection.parentId ?? "none",
    });
    setFormError(null);
  }, [open, collection, reset]);
  /* eslint-enable react-hooks/set-state-in-effect */

  const onSubmit = async (values: EditCollectionValues) => {
    setFormError(null);
    try {
      const result = await updateCollectionAction({
        id: collection.id,
        name: values.name,
        description: values.description,
        parentId: values.parentId === "none" ? null : values.parentId,
      });

      if (result.ok) {
        toast.success("Collection updated", { description: values.name.trim() });
        onOpenChange(false);
        router.refresh();
        return;
      }

      const message = result.error ?? "Could not update the collection. Try again.";
      setFormError(message);
      toast.error(message);
    } catch {
      const message = "Could not update the collection. Check your connection and try again.";
      setFormError(message);
      toast.error(message);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => (isSubmitting ? undefined : onOpenChange(next))}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Edit collection</DialogTitle>
          <DialogDescription>
            Update the name, description or parent of this collection.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit(onSubmit)} noValidate className="flex flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="edit-collection-name">Name</Label>
            <Input
              id="edit-collection-name"
              autoComplete="off"
              aria-invalid={Boolean(errors.name)}
              aria-describedby={errors.name ? "edit-collection-name-error" : undefined}
              {...register("name")}
            />
            {errors.name && (
              <p
                id="edit-collection-name-error"
                role="alert"
                className="text-destructive text-xs font-medium"
              >
                {errors.name.message}
              </p>
            )}
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="edit-collection-description">
              Description <span className="text-muted-foreground font-normal">(optional)</span>
            </Label>
            <Textarea
              id="edit-collection-description"
              rows={2}
              aria-invalid={Boolean(errors.description)}
              {...register("description")}
            />
            {errors.description && (
              <p role="alert" className="text-destructive text-xs font-medium">
                {errors.description.message}
              </p>
            )}
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="edit-collection-parent">Parent collection</Label>
            <Select id="edit-collection-parent" {...register("parentId")}>
              <option value="none">No parent (top level)</option>
              {parentOptions.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </Select>
            <p className="text-muted-foreground text-xs">
              This collection and its sub-collections are not listed, so a collection cannot be
              placed inside itself.
            </p>
          </div>

          {formError && (
            <p role="alert" className="text-destructive text-sm font-medium">
              {formError}
            </p>
          )}

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={isSubmitting}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={isSubmitting}>
              {isSubmitting ? <Loader2 className="animate-spin" /> : <Save />}
              {isSubmitting ? "Saving…" : "Save changes"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
