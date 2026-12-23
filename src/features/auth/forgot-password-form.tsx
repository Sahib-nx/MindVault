"use client";

import * as React from "react";
import Link from "next/link";
import { zodResolver } from "@hookform/resolvers/zod";
import { ArrowLeft, KeyRound, MailCheck } from "lucide-react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { requestPasswordResetAction } from "@/features/auth/actions";
import { FieldError, FormAlert } from "@/features/auth/form-parts";
import { forgotPasswordSchema, type ForgotPasswordInput } from "@/features/auth/schemas";

export function ForgotPasswordForm() {
  const [pending, startTransition] = React.useTransition();
  const [formError, setFormError] = React.useState<string | null>(null);
  const [sentMessage, setSentMessage] = React.useState<string | null>(null);

  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<ForgotPasswordInput>({
    resolver: zodResolver(forgotPasswordSchema),
    defaultValues: { email: "" },
    mode: "onTouched",
  });

  const onSubmit = (values: ForgotPasswordInput) => {
    setFormError(null);
    startTransition(async () => {
      try {
        const result = await requestPasswordResetAction(values);
        if (!result.ok) {
          setFormError(result.error);
          toast.error("Could not send the reset email", { description: result.error });
          return;
        }
        setSentMessage(result.message ?? "Check your email for a reset link.");
      } catch {
        const message = "Could not send the reset email. Check your connection and try again.";
        setFormError(message);
        toast.error("Could not send the reset email", { description: message });
      }
    });
  };

  if (sentMessage) {
    return (
      <div className="border-border bg-card shadow-card w-full max-w-md rounded-2xl border p-6 sm:p-8">
        <span className="bg-accent text-accent-foreground mb-5 flex size-11 items-center justify-center rounded-xl">
          <MailCheck className="size-5" aria-hidden />
        </span>
        <h1 className="text-2xl font-semibold tracking-tight">Check your email</h1>
        <p className="text-muted-foreground mt-2 text-sm leading-relaxed">{sentMessage}</p>
        <div className="mt-6">
          <FormAlert tone="info">
            The link expires after a short time and works once. Open it on this device to set a new
            password.
          </FormAlert>
        </div>
        <Button asChild variant="outline" size="lg" className="mt-5 w-full">
          <Link href="/login">
            <ArrowLeft />
            Back to sign in
          </Link>
        </Button>
      </div>
    );
  }

  return (
    <div className="border-border bg-card shadow-card w-full max-w-md rounded-2xl border p-6 sm:p-8">
      <div className="mb-6 space-y-1.5">
        <p className="text-primary text-xs font-semibold tracking-[0.12em] uppercase">
          Account recovery
        </p>
        <h1 className="text-2xl font-semibold tracking-tight">Reset your password</h1>
        <p className="text-muted-foreground text-sm leading-relaxed">
          Enter your email address. We will send you a link to choose a new password.
        </p>
      </div>

      {formError && (
        <div className="mb-4">
          <FormAlert tone="error">{formError}</FormAlert>
        </div>
      )}

      <form onSubmit={handleSubmit(onSubmit)} noValidate className="flex flex-col gap-4">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="forgot-email">Email</Label>
          <Input
            id="forgot-email"
            type="email"
            inputMode="email"
            autoComplete="email"
            placeholder="you@example.com"
            aria-invalid={Boolean(errors.email)}
            aria-describedby={errors.email ? "forgot-email-error" : undefined}
            disabled={pending}
            {...register("email")}
          />
          <FieldError id="forgot-email-error" message={errors.email?.message} />
        </div>

        <Button type="submit" size="lg" disabled={pending} className="mt-1 w-full">
          {pending ? (
            "Sending the link…"
          ) : (
            <>
              <KeyRound />
              Send reset link
            </>
          )}
        </Button>
      </form>

      <p className="text-muted-foreground mt-6 text-center text-sm">
        Remembered your password?{" "}
        <Link href="/login" className="text-primary font-medium underline-offset-4 hover:underline">
          Back to sign in
        </Link>
      </p>
    </div>
  );
}
