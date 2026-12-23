"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { zodResolver } from "@hookform/resolvers/zod";
import { FolderPlus, Loader2 } from "lucide-react";
import { useForm, useWatch } from "react-hook-form";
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
import { createCollectionAction } from "@/features/library/actions";
import { useLibrary } from "@/features/library/library-provider";
import {
  collectionColorKeys,
  collectionColorMap,
  collectionIconKeys,
  collectionIconMap,
} from "@/lib/resource-meta";
import { cn } from "@/lib/utils";

const createCollectionSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, { error: "Enter a name for the collection." })
    .max(60, { error: "Keep the name under 60 characters." }),
  description: z.string().trim().max(300, { error: "Keep the description under 300 characters." }),
  icon: z.enum(["code", "sparkles", "lightbulb", "palette", "book", "briefcase", "video", "brain"]),
  color: z.enum(["indigo", "violet", "emerald", "amber", "rose", "sky"]),
  parentId: z.string(),
});

type CreateCollectionValues = z.infer<typeof createCollectionSchema>;

const defaultValues: CreateCollectionValues = {
  name: "",
  description: "",
  icon: "sparkles",
  color: "indigo",
  parentId: "none",
};

export function CreateCollectionDialog() {
  const router = useRouter();
  const { createCollectionOpen, closeCreateCollection, collections } = useLibrary();
  const [formError, setFormError] = React.useState<string | null>(null);

  const {
    register,
    handleSubmit,
    reset,
    setValue,
    control,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<CreateCollectionValues>({
    resolver: zodResolver(createCollectionSchema),
    defaultValues,
    mode: "onTouched",
  });

  const selectedIcon = useWatch({ control, name: "icon" });
  const selectedColor = useWatch({ control, name: "color" });
  const SelectedIcon = collectionIconMap[selectedIcon];

  /* eslint-disable react-hooks/set-state-in-effect */
  React.useEffect(() => {
    if (createCollectionOpen) {
      reset(defaultValues);
      setFormError(null);
    }
  }, [createCollectionOpen, reset]);
  /* eslint-enable react-hooks/set-state-in-effect */

  const onSubmit = async (values: CreateCollectionValues) => {
    setFormError(null);
    const duplicate = collections.some(
      (collection) => collection.name.trim().toLowerCase() === values.name.trim().toLowerCase(),
    );
    if (duplicate) {
      setError("name", {
        type: "manual",
        message: "A collection with this name already exists.",
      });
      return;
    }

    try {
      const result = await createCollectionAction({
        name: values.name,
        description: values.description,
        icon: values.icon,
        color: values.color,
        parentId: values.parentId === "none" ? null : values.parentId,
      });

      if (result.ok && result.data) {
        toast.success("Collection created", {
          description: `"${result.data.name}" is ready in your library.`,
        });
        closeCreateCollection();
        router.refresh();
        return;
      }

      const message = result.error ?? "Could not create the collection. Try again.";
      if (result.code === "conflict") {
        setError("name", { type: "manual", message });
      } else {
        setFormError(message);
      }
      toast.error(message);
    } catch {
      const message = "Could not create the collection. Check your connection and try again.";
      setFormError(message);
      toast.error(message);
    }
  };

  return (
    <Dialog
      open={createCollectionOpen}
      onOpenChange={(open) => (open ? undefined : closeCreateCollection())}
    >
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Create a collection</DialogTitle>
          <DialogDescription>
            Group related resources by topic so they are easy to find later. Collections can be
            nested inside another collection.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit(onSubmit)} noValidate className="flex flex-col gap-4">
          <div className="flex items-start gap-3">
            <span
              className={cn(
                "mt-6 flex size-11 shrink-0 items-center justify-center rounded-xl",
                collectionColorMap[selectedColor].tile,
              )}
              aria-hidden
            >
              <SelectedIcon className="size-5" />
            </span>
            <div className="flex min-w-0 flex-1 flex-col gap-1.5">
              <Label htmlFor="collection-name">Name</Label>
              <Input
                id="collection-name"
                placeholder="e.g. Machine Learning"
                autoComplete="off"
                aria-invalid={Boolean(errors.name)}
                aria-describedby={errors.name ? "collection-name-error" : undefined}
                {...register("name")}
              />
              {errors.name && (
                <p
                  id="collection-name-error"
                  role="alert"
                  className="text-destructive text-xs font-medium"
                >
                  {errors.name.message}
                </p>
              )}
            </div>
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="collection-description">
              Description <span className="text-muted-foreground font-normal">(optional)</span>
            </Label>
            <Textarea
              id="collection-description"
              rows={2}
              placeholder="What belongs in this collection?"
              aria-invalid={Boolean(errors.description)}
              aria-describedby={errors.description ? "collection-description-error" : undefined}
              {...register("description")}
            />
            {errors.description && (
              <p
                id="collection-description-error"
                role="alert"
                className="text-destructive text-xs font-medium"
              >
                {errors.description.message}
              </p>
            )}
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="collection-parent">Parent collection</Label>
            <Select id="collection-parent" {...register("parentId")}>
              <option value="none">No parent (top level)</option>
              {collections.map((collection) => (
                <option key={collection.id} value={collection.id}>
                  {collection.name}
                </option>
              ))}
            </Select>
            {errors.parentId && (
              <p role="alert" className="text-destructive text-xs font-medium">
                {errors.parentId.message}
              </p>
            )}
          </div>

          <fieldset className="flex flex-col gap-2">
            <legend className="mb-2 text-sm font-medium">Icon</legend>
            <div className="grid grid-cols-8 gap-1.5">
              {collectionIconKeys.map((key) => {
                const Icon = collectionIconMap[key];
                const active = selectedIcon === key;
                return (
                  <button
                    key={key}
                    type="button"
                    aria-label={`Icon: ${key}`}
                    aria-pressed={active}
                    onClick={() => setValue("icon", key, { shouldDirty: true })}
                    className={cn(
                      "focus-visible:ring-ring flex aspect-square cursor-pointer items-center justify-center rounded-lg border transition-colors outline-none focus-visible:ring-2",
                      active
                        ? "border-primary bg-primary/12 text-primary"
                        : "border-border bg-card text-muted-foreground hover:bg-accent hover:text-accent-foreground",
                    )}
                  >
                    <Icon className="size-4" aria-hidden />
                  </button>
                );
              })}
            </div>
          </fieldset>

          <fieldset className="flex flex-col gap-2">
            <legend className="mb-2 text-sm font-medium">Color</legend>
            <div className="flex flex-wrap gap-2">
              {collectionColorKeys.map((key) => {
                const active = selectedColor === key;
                return (
                  <button
                    key={key}
                    type="button"
                    aria-label={`Color: ${collectionColorMap[key].label}`}
                    aria-pressed={active}
                    onClick={() => setValue("color", key, { shouldDirty: true })}
                    className={cn(
                      "focus-visible:ring-ring flex cursor-pointer items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors outline-none focus-visible:ring-2",
                      active
                        ? "border-primary bg-primary/10 text-foreground"
                        : "border-border text-muted-foreground hover:bg-accent hover:text-accent-foreground",
                    )}
                  >
                    <span
                      className={cn("size-2.5 rounded-full", collectionColorMap[key].dot)}
                      aria-hidden
                    />
                    {collectionColorMap[key].label}
                  </button>
                );
              })}
            </div>
          </fieldset>

          {formError && (
            <p role="alert" className="text-destructive text-sm font-medium">
              {formError}
            </p>
          )}

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={closeCreateCollection}
              disabled={isSubmitting}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={isSubmitting}>
              {isSubmitting ? <Loader2 className="animate-spin" /> : <FolderPlus />}
              {isSubmitting ? "Creating…" : "Create collection"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
