"use client";

import * as React from "react";

import { ErrorState } from "@/components/shared/error-state";

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  React.useEffect(() => {
    console.error("MindVault route error:", error);
  }, [error]);

  return (
    <ErrorState
      title="Something went wrong"
      description="This page hit an unexpected error. Your saved library is stored safely in your account. Try again, or go back to the overview."
      onRetry={reset}
    />
  );
}
