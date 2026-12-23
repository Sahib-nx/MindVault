"use client";

import * as React from "react";
import Link from "next/link";
import { zodResolver } from "@hookform/resolvers/zod";
import { ShieldCheck } from "lucide-react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { updatePasswordAction } from "@/features/auth/actions";
import { FieldError, FormAlert, PasswordInput } from "@/features/auth/form-parts";
import { resetPasswordSchema, type ResetPasswordInput } from "@/features/auth/schemas";

export function ResetPasswordForm() {
  const [pending, startTransition] = React.useTransition();
  const [formError, setFormError] = React.useState<string | null>(null);

  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<ResetPasswordInput>({
    resolver: zodResolver(resetPasswordSchema),
    defaultValues: { password: "", confirmPassword: "" },
    mode: "onTouched",
  });

  const onSubmit = (values: ResetPasswordInput) => {
    setFormError(null);
    startTransition(async () => {
      try {
        const result = await updatePasswordAction(values);
        if (!result.ok) {
          setFormError(result.error);
          toast.error("Could not update the password", { description: result.error });
        }
      } catch {
        const message = "Could not update the password. Check your connection and try again.";
        setFormError(message);
        toast.error("Could not update the password", { description: message });
      }
    });
  };

  return (
    <div className="border-border bg-card shadow-card w-full max-w-md rounded-2xl border p-6 sm:p-8">
      <div className="mb-6 space-y-1.5">
        <p className="text-primary text-xs font-semibold tracking-[0.12em] uppercase">
          New password
        </p>
        <h1 className="text-2xl font-semibold tracking-tight">Choose a new password</h1>
        <p className="text-muted-foreground text-sm leading-relaxed">
          Enter a new password for your MindVault account. You will be signed in after the change.
        </p>
      </div>

      {formError && (
        <div className="mb-4">
          <FormAlert tone="error">
            {formError}{" "}
            <Link href="/forgot-password" className="font-medium underline underline-offset-4">
              Request a new link
            </Link>
          </FormAlert>
        </div>
      )}

      <form onSubmit={handleSubmit(onSubmit)} noValidate className="flex flex-col gap-4">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="reset-password">New password</Label>
          <PasswordInput
            id="reset-password"
            autoComplete="new-password"
            placeholder="At least 8 characters"
            aria-invalid={Boolean(errors.password)}
            aria-describedby={errors.password ? "reset-password-error" : "reset-password-hint"}
            disabled={pending}
            {...register("password")}
          />
          <p id="reset-password-hint" className="text-muted-foreground text-xs">
            Use 8 characters or more.
          </p>
          <FieldError id="reset-password-error" message={errors.password?.message} />
        </div>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="reset-confirm">Confirm new password</Label>
          <PasswordInput
            id="reset-confirm"
            autoComplete="new-password"
            placeholder="Repeat the new password"
            aria-invalid={Boolean(errors.confirmPassword)}
            aria-describedby={errors.confirmPassword ? "reset-confirm-error" : undefined}
            disabled={pending}
            {...register("confirmPassword")}
          />
          <FieldError id="reset-confirm-error" message={errors.confirmPassword?.message} />
        </div>

        <Button type="submit" size="lg" disabled={pending} className="mt-1 w-full">
          {pending ? (
            "Saving the new password…"
          ) : (
            <>
              <ShieldCheck />
              Save new password
            </>
          )}
        </Button>
      </form>

      <p className="text-muted-foreground mt-6 text-center text-sm">
        <Link href="/login" className="text-primary font-medium underline-offset-4 hover:underline">
          Back to sign in
        </Link>
      </p>
    </div>
  );
}
