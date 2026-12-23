import * as React from "react";

import { Logo } from "@/components/brand/logo";
import { ThemeToggle } from "@/components/shared/theme-toggle";

/** Minimal public layout for offline and shared-link pages (no app shell or private data). */
export function PublicShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="bg-background flex min-h-dvh flex-col">
      <header className="border-border flex h-16 shrink-0 items-center justify-between border-b px-4 sm:px-6">
        <Logo />
        <ThemeToggle />
      </header>
      <main
        id="main-content"
        className="flex flex-1 flex-col items-center justify-center px-4 py-10 sm:px-6"
      >
        {children}
      </main>
      <footer className="text-muted-foreground px-4 pb-6 text-center text-xs sm:px-6">
        MindVault — Save anything once. Find it whenever you need it.
      </footer>
    </div>
  );
}
