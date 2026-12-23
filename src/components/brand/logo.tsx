import Link from "next/link";
import { Vault } from "lucide-react";

import { cn } from "@/lib/utils";

interface LogoProps {
  collapsed?: boolean;
  className?: string;
  href?: string;
}

/** MindVault brand mark + wordmark. */
export function Logo({ collapsed = false, className, href = "/" }: LogoProps) {
  const content = (
    <>
      <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-500 to-violet-600 text-white shadow-[0_4px_14px_-4px_rgb(99_102_241/0.6)]">
        <Vault className="size-5" strokeWidth={2.2} aria-hidden />
      </span>
      {!collapsed && (
        <span className="flex min-w-0 flex-col leading-none">
          <span className="font-display text-foreground text-[1.2rem] font-semibold tracking-tight">
            MindVault
          </span>
          <span className="text-muted-foreground mt-0.5 text-[10px] font-medium tracking-[0.14em] uppercase">
            Personal library
          </span>
        </span>
      )}
    </>
  );

  return (
    <Link
      href={href}
      aria-label="MindVault home"
      className={cn(
        "focus-visible:ring-ring flex items-center gap-2.5 rounded-lg outline-none focus-visible:ring-2",
        className,
      )}
    >
      {content}
    </Link>
  );
}
