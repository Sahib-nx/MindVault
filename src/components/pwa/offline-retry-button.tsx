"use client";

import { RefreshCw } from "lucide-react";

import { Button } from "@/components/ui/button";

export function OfflineRetryButton() {
  return (
    <Button type="button" variant="outline" onClick={() => window.location.reload()}>
      <RefreshCw aria-hidden />
      Try again
    </Button>
  );
}
