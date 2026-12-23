"use client";

import * as React from "react";
import Link from "next/link";
import { zodResolver } from "@hookform/resolvers/zod";
import { ArrowRight, LogIn } from "lucide-react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { signInAction } from "@/features/auth/actions";
import { FieldError, FormAlert, PasswordInput } from "@/features/auth/form-parts";
import { loginSchema, type LoginInput } from "@/features/auth/schemas";
import { withNextParam } from "@/lib/auth/paths";

export function LoginForm({
  next,
  linkError = false,
  resetSuccess = false,
}: {
  next: string;
  linkError?: boolean;
  resetSuccess?: boolean;
}) {
  const [pending, startTransition] = React.useTransition();
  const [formError, setFormError] = React.useState<string | null>(null);

  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<LoginInput>({
    resolver: zodResolver(loginSchema),
    defaultValues: { email: "", password: "" },
    mode: "onTouched",
  });

  const onSubmit = (values: LoginInput) => {
    setFormError(null);
    startTransition(async () => {
      try {
        const result = await signInAction(values, next);
        if (!result.ok) {
          setFormError(result.error);
          toast.error("Sign in failed", { description: result.error });
        }
      } catch {
        const message = "Could not reach the sign-in service. Check your connection and try again.";
        setFormError(message);
        toast.error("Sign in failed", { description: message });
      }
    });
  };

  return (
    <div className="border-border bg-card shadow-card w-full max-w-md rounded-2xl border p-6 sm:p-8">
      <div className="mb-6 space-y-1.5">
        <p className="text-primary text-xs font-semibold tracking-[0.12em] uppercase">
          Welcome back
        </p>
        <h1 className="text-2xl font-semibold tracking-tight">Sign in to MindVault</h1>
        <p className="text-muted-foreground text-sm leading-relaxed">
          Open your library and continue where you left off.
        </p>
      </div>

      {linkError && (
        <div className="mb-4">
          <FormAlert tone="error">
            That link is invalid or has expired. Request a new one and try again.
          </FormAlert>
        </div>
      )}
      {resetSuccess && (
        <div className="mb-4">
          <FormAlert tone="success">
            Your password was updated. Sign in with the new password.
          </FormAlert>
        </div>
      )}
      {formError && (
        <div className="mb-4">
          <FormAlert tone="error">{formError}</FormAlert>
        </div>
      )}

      <form onSubmit={handleSubmit(onSubmit)} noValidate className="flex flex-col gap-4">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="login-email">Email</Label>
          <Input
            id="login-email"
            type="email"
            inputMode="email"
            autoComplete="email"
            placeholder="you@example.com"
            aria-invalid={Boolean(errors.email)}
            aria-describedby={errors.email ? "login-email-error" : undefined}
            disabled={pending}
            {...register("email")}
          />
          <FieldError id="login-email-error" message={errors.email?.message} />
        </div>

        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between gap-2">
            <Label htmlFor="login-password">Password</Label>
            <Link
              href="/forgot-password"
              className="text-primary text-xs font-medium underline-offset-4 hover:underline"
            >
              Forgot password?
            </Link>
          </div>
          <PasswordInput
            id="login-password"
            autoComplete="current-password"
            placeholder="Your password"
            aria-invalid={Boolean(errors.password)}
            aria-describedby={errors.password ? "login-password-error" : undefined}
            disabled={pending}
            {...register("password")}
          />
          <FieldError id="login-password-error" message={errors.password?.message} />
        </div>

        <Button type="submit" size="lg" disabled={pending} className="mt-1 w-full">
          {pending ? (
            "Signing in…"
          ) : (
            <>
              <LogIn />
              Sign in
            </>
          )}
        </Button>
      </form>

      <p className="text-muted-foreground mt-6 text-center text-sm">
        New to MindVault?{" "}
        <Link
          href={withNextParam("/signup", next)}
          className="text-primary font-medium underline-offset-4 hover:underline"
        >
          Create an account
          <ArrowRight className="ml-0.5 inline size-3.5" aria-hidden />
        </Link>
      </p>
    </div>
  );
}
