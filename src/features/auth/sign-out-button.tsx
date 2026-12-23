"use client";

import * as React from "react";
import { LogOut } from "lucide-react";

import { Button, type ButtonProps } from "@/components/ui/button";
import { signOutAction } from "@/features/auth/actions";

/** Sign out button. Clears the Supabase session on the server, then redirects. */
export function SignOutButton({
  variant = "outline",
  showLabel = true,
  ...props
}: Omit<ButtonProps, "onClick" | "type"> & { showLabel?: boolean }) {
  const [pending, startTransition] = React.useTransition();

  return (
    <Button
      {...props}
      type="button"
      variant={variant}
      disabled={pending || props.disabled}
      onClick={() => startTransition(() => signOutAction())}
    >
      <LogOut />
      {showLabel && (pending ? "Signing out…" : "Sign out")}
    </Button>
  );
}
