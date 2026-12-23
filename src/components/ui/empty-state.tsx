import * as React from "react";

import { cn } from "@/lib/utils";

interface EmptyStateProps extends React.ComponentProps<"div"> {
  icon?: React.ReactNode;
  title: string;
  description?: string;
  action?: React.ReactNode;
  /** Compact variant for use inside cards or narrow panels. */
  size?: "default" | "sm";
}

function EmptyState({
  icon,
  title,
  description,
  action,
  size = "default",
  className,
  ...props
}: EmptyStateProps) {
  return (
    <div
      data-slot="empty-state"
      className={cn(
        "border-border bg-muted/30 flex flex-col items-center justify-center rounded-xl border border-dashed px-6 text-center",
        size === "default" ? "py-14" : "py-8",
        className,
      )}
      {...props}
    >
      {icon && (
        <div className="bg-accent text-accent-foreground mb-4 flex size-11 items-center justify-center rounded-xl [&_svg]:size-5">
          {icon}
        </div>
      )}
      <h3
        className={cn("font-semibold tracking-tight", size === "default" ? "text-base" : "text-sm")}
      >
        {title}
      </h3>
      {description && (
        <p className="text-muted-foreground mt-1.5 max-w-sm text-sm leading-relaxed">
          {description}
        </p>
      )}
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}

export { EmptyState };
