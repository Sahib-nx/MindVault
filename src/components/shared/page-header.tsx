import * as React from "react";

import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

interface PageHeaderProps {
  title: string;
  description?: string;
  actions?: React.ReactNode;
  /** Optional eyebrow label above the title. */
  eyebrow?: string;
  className?: string;
}

export function PageHeader({ title, description, actions, eyebrow, className }: PageHeaderProps) {
  return (
    <div
      className={cn("flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between", className)}
    >
      <div className="min-w-0 space-y-1.5">
        {eyebrow && (
          <p className="text-primary text-xs font-semibold tracking-[0.12em] uppercase">
            {eyebrow}
          </p>
        )}
        <h2 className="text-balance-title text-2xl font-semibold tracking-tight sm:text-[1.75rem] sm:leading-tight">
          {title}
        </h2>
        {description && (
          <p className="text-muted-foreground max-w-2xl text-sm leading-relaxed sm:text-[15px]">
            {description}
          </p>
        )}
      </div>
      {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

interface DemoNoticeProps {
  children?: React.ReactNode;
  className?: string;
}

/** Small, consistent badge that marks demo content. */
export function DemoBadge({
  label = "Demo data",
  className,
}: {
  label?: string;
  className?: string;
}) {
  return (
    <Badge variant="warning" className={cn("gap-1.5", className)}>
      <span className="size-1.5 rounded-full bg-current" aria-hidden />
      {label}
    </Badge>
  );
}

/** Inline note that explains where demo content comes from. */
export function DemoNotice({ children, className }: DemoNoticeProps) {
  return (
    <p
      className={cn(
        "flex items-start gap-2 rounded-lg border border-amber-500/25 bg-amber-500/8 px-3 py-2 text-xs leading-relaxed text-amber-800 dark:text-amber-200/90",
        className,
      )}
    >
      <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-amber-500" aria-hidden />
      <span>{children}</span>
    </p>
  );
}
