import Link from "next/link";
import { CircleAlert, RotateCcw } from "lucide-react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

interface ErrorStateProps {
  title: string;
  description: string;
  onRetry: () => void;
  /** Wrap the message in a card (used inside the app shell). */
  contained?: boolean;
  backHref?: string;
  backLabel?: string;
}

/** Shared recovery message for route-level error boundaries. */
export function ErrorState({
  title,
  description,
  onRetry,
  contained = false,
  backHref = "/",
  backLabel = "Back to overview",
}: ErrorStateProps) {
  return (
    <div
      role="alert"
      className={cn(
        "mx-auto flex flex-col items-center gap-4 text-center",
        contained
          ? "border-border bg-card shadow-card max-w-lg rounded-2xl border px-5 py-10"
          : "min-h-[60vh] justify-center px-4",
      )}
    >
      <span className="bg-destructive/12 text-destructive flex size-12 items-center justify-center rounded-xl">
        <CircleAlert className="size-6" aria-hidden />
      </span>
      <div className="space-y-1.5">
        <h2 className="text-xl font-semibold tracking-tight">{title}</h2>
        <p className="text-muted-foreground mx-auto max-w-md text-sm leading-relaxed">
          {description}
        </p>
      </div>
      <div className="flex flex-wrap justify-center gap-2">
        <Button onClick={onRetry}>
          <RotateCcw />
          Try again
        </Button>
        <Button variant="outline" asChild>
          <Link href={backHref}>{backLabel}</Link>
        </Button>
      </div>
    </div>
  );
}
