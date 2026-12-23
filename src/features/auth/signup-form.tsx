"use client";

import * as React from "react";
import Link from "next/link";
import { zodResolver } from "@hookform/resolvers/zod";
import { MailCheck, UserPlus } from "lucide-react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { signUpAction } from "@/features/auth/actions";
import { FieldError, FormAlert, PasswordInput } from "@/features/auth/form-parts";
import { signupSchema, type SignupInput } from "@/features/auth/schemas";
import { withNextParam } from "@/lib/auth/paths";

export function SignupForm({ next }: { next: string }) {
  const [pending, startTransition] = React.useTransition();
  const [formError, setFormError] = React.useState<string | null>(null);
  const [confirmationMessage, setConfirmationMessage] = React.useState<string | null>(null);

  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<SignupInput>({
    resolver: zodResolver(signupSchema),
    defaultValues: { displayName: "", email: "", password: "", confirmPassword: "" },
    mode: "onTouched",
  });

  const onSubmit = (values: SignupInput) => {
    setFormError(null);
    startTransition(async () => {
      try {
        const result = await signUpAction(values, next);
        if (!result.ok) {
          setFormError(result.error);
          toast.error("Could not create the account", { description: result.error });
          return;
        }
        if (result.needsEmailConfirmation) {
          setConfirmationMessage(result.message ?? "Check your email to confirm your account.");
          toast.success("Check your email", { description: "We sent you a confirmation link." });
        }
      } catch {
        const message = "Could not reach the sign-up service. Check your connection and try again.";
        setFormError(message);
        toast.error("Could not create the account", { description: message });
      }
    });
  };

  if (confirmationMessage) {
    return (
      <div className="border-border bg-card shadow-card w-full max-w-md rounded-2xl border p-6 sm:p-8">
        <span className="bg-accent text-accent-foreground mb-5 flex size-11 items-center justify-center rounded-xl">
          <MailCheck className="size-5" aria-hidden />
        </span>
        <h1 className="text-2xl font-semibold tracking-tight">Check your email</h1>
        <p className="text-muted-foreground mt-2 text-sm leading-relaxed">{confirmationMessage}</p>
        <div className="mt-6">
          <FormAlert tone="info">
            The link opens MindVault and signs you in. If you do not see the email, check your spam
            folder.
          </FormAlert>
        </div>
        <Button asChild size="lg" className="mt-5 w-full">
          <Link href={withNextParam("/login", next)}>Back to sign in</Link>
        </Button>
      </div>
    );
  }

  return (
    <div className="border-border bg-card shadow-card w-full max-w-md rounded-2xl border p-6 sm:p-8">
      <div className="mb-6 space-y-1.5">
        <p className="text-primary text-xs font-semibold tracking-[0.12em] uppercase">
          Create your vault
        </p>
        <h1 className="text-2xl font-semibold tracking-tight">Create a MindVault account</h1>
        <p className="text-muted-foreground text-sm leading-relaxed">
          Your library, collections and notes stay private to your account.
        </p>
      </div>

      {formError && (
        <div className="mb-4">
          <FormAlert tone="error">{formError}</FormAlert>
        </div>
      )}

      <form onSubmit={handleSubmit(onSubmit)} noValidate className="flex flex-col gap-4">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="signup-name">Display name</Label>
          <Input
            id="signup-name"
            autoComplete="name"
            placeholder="Ada Lovelace"
            aria-invalid={Boolean(errors.displayName)}
            aria-describedby={errors.displayName ? "signup-name-error" : undefined}
            disabled={pending}
            {...register("displayName")}
          />
          <FieldError id="signup-name-error" message={errors.displayName?.message} />
        </div>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="signup-email">Email</Label>
          <Input
            id="signup-email"
            type="email"
            inputMode="email"
            autoComplete="email"
            placeholder="you@example.com"
            aria-invalid={Boolean(errors.email)}
            aria-describedby={errors.email ? "signup-email-error" : undefined}
            disabled={pending}
            {...register("email")}
          />
          <FieldError id="signup-email-error" message={errors.email?.message} />
        </div>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="signup-password">Password</Label>
          <PasswordInput
            id="signup-password"
            autoComplete="new-password"
            placeholder="At least 8 characters"
            aria-invalid={Boolean(errors.password)}
            aria-describedby={errors.password ? "signup-password-error" : "signup-password-hint"}
            disabled={pending}
            {...register("password")}
          />
          <p id="signup-password-hint" className="text-muted-foreground text-xs">
            Use 8 characters or more.
          </p>
          <FieldError id="signup-password-error" message={errors.password?.message} />
        </div>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="signup-confirm">Confirm password</Label>
          <PasswordInput
            id="signup-confirm"
            autoComplete="new-password"
            placeholder="Repeat your password"
            aria-invalid={Boolean(errors.confirmPassword)}
            aria-describedby={errors.confirmPassword ? "signup-confirm-error" : undefined}
            disabled={pending}
            {...register("confirmPassword")}
          />
          <FieldError id="signup-confirm-error" message={errors.confirmPassword?.message} />
        </div>

        <Button type="submit" size="lg" disabled={pending} className="mt-1 w-full">
          {pending ? (
            "Creating your account…"
          ) : (
            <>
              <UserPlus />
              Create account
            </>
          )}
        </Button>
      </form>

      <p className="text-muted-foreground mt-6 text-center text-sm">
        Already have an account?{" "}
        <Link
          href={withNextParam("/login", next)}
          className="text-primary font-medium underline-offset-4 hover:underline"
        >
          Sign in
        </Link>
      </p>
    </div>
  );
}
