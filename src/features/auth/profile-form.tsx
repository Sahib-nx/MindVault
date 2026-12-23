"use client";

import * as React from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { Save } from "lucide-react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { updateProfileAction } from "@/features/auth/actions";
import { FieldError } from "@/features/auth/form-parts";
import { profileSchema, type ProfileInput } from "@/features/auth/schemas";

/** Lets the user change their display name. The server takes the user id from the session. */
export function ProfileForm({ displayName }: { displayName: string }) {
  const [pending, startTransition] = React.useTransition();
  const [formError, setFormError] = React.useState<string | null>(null);

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isDirty },
  } = useForm<ProfileInput>({
    resolver: zodResolver(profileSchema),
    defaultValues: { displayName },
    mode: "onTouched",
  });

  const onSubmit = (values: ProfileInput) => {
    setFormError(null);
    startTransition(async () => {
      try {
        const result = await updateProfileAction(values);
        if (!result.ok) {
          setFormError(result.error);
          toast.error("Could not save your profile", { description: result.error });
          return;
        }
        reset({ displayName: values.displayName.trim() });
        toast.success("Profile saved");
      } catch {
        const message = "Could not save your profile. Check your connection and try again.";
        setFormError(message);
        toast.error("Could not save your profile", { description: message });
      }
    });
  };

  return (
    <form onSubmit={handleSubmit(onSubmit)} noValidate className="flex flex-col gap-4">
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="profile-display-name">Display name</Label>
        <Input
          id="profile-display-name"
          autoComplete="name"
          placeholder="Ada Lovelace"
          aria-invalid={Boolean(errors.displayName)}
          aria-describedby={errors.displayName ? "profile-display-name-error" : undefined}
          disabled={pending}
          {...register("displayName")}
        />
        <FieldError id="profile-display-name-error" message={errors.displayName?.message} />
        <p className="text-muted-foreground text-xs">
          This name appears in the top bar and sidebar.
        </p>
      </div>

      {formError && (
        <p role="alert" className="text-destructive text-xs font-medium">
          {formError}
        </p>
      )}

      <div>
        <Button type="submit" disabled={pending || !isDirty}>
          {pending ? (
            "Saving…"
          ) : (
            <>
              <Save />
              Save profile
            </>
          )}
        </Button>
      </div>
    </form>
  );
}
