"use client";

import * as React from "react";

import { ErrorState } from "@/components/shared/error-state";

/**
 * Error boundary inside the authenticated shell. The sidebar, top bar and
 * mobile navigation stay usable while the failed page offers recovery.
 */
export default function AppError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  React.useEffect(() => {
    console.error("MindVault app error:", error);
  }, [error]);

  return (
    <ErrorState
      contained
      title="This page could not load"
      description="Something unexpected happened while loading this page. Your saved library is safe. Try again, or open another page from the navigation."
      onRetry={reset}
    />
  );
}
