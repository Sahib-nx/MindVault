"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { ChevronRight, LogOut, Plus, Search, Settings } from "lucide-react";

import { MobileNavDrawer } from "@/components/layout/mobile-nav";
import { ThemeToggle } from "@/components/shared/theme-toggle";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { signOutAction } from "@/features/auth/actions";
import { useLibrary } from "@/features/library/library-provider";
import { getNavItemByPath } from "@/lib/site";
import { getInitials } from "@/lib/utils";
import type { AppUser } from "@/types";

function getPageTitle(pathname: string): string {
  return getNavItemByPath(pathname)?.label ?? "MindVault";
}

export function Topbar({ user }: { user: AppUser }) {
  const pathname = usePathname();
  const router = useRouter();
  const { openSaveDialog } = useLibrary();
  const searchInputRef = React.useRef<HTMLInputElement>(null);
  const [signingOut, startSignOut] = React.useTransition();
  const title = getPageTitle(pathname);

  // Ctrl/Cmd + K focuses the global search field.
  React.useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        const input = searchInputRef.current;
        if (!input) return;
        event.preventDefault();
        input.focus();
        input.select();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const onSearchSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const query = String(data.get("q") ?? "").trim();
    router.push(query ? `/search?q=${encodeURIComponent(query)}` : "/search");
  };

  return (
    <header className="border-border bg-background/85 sticky top-0 z-30 flex h-16 shrink-0 items-center gap-2 border-b px-3 backdrop-blur-md sm:px-5 lg:px-7">
      <MobileNavDrawer user={user} />

      {/* Breadcrumb / page title */}
      <div className="flex min-w-0 flex-1 items-center gap-1.5">
        <Link
          href="/"
          className="text-muted-foreground hover:text-foreground focus-visible:ring-ring hidden rounded-md text-sm transition-colors focus-visible:ring-2 focus-visible:outline-none lg:inline"
        >
          MindVault
        </Link>
        <ChevronRight className="text-muted-foreground/60 hidden size-3.5 lg:inline" aria-hidden />
        <h1 className="truncate text-[15px] font-semibold tracking-tight">{title}</h1>
      </div>

      {/* Global search entry point */}
      <form
        role="search"
        onSubmit={onSearchSubmit}
        className="hidden w-full max-w-xs items-center sm:flex md:max-w-sm"
      >
        <label htmlFor="global-search" className="sr-only">
          Search your library
        </label>
        <div className="relative flex w-full items-center">
          <Search
            className="text-muted-foreground pointer-events-none absolute left-3 size-4"
            aria-hidden
          />
          <input
            ref={searchInputRef}
            id="global-search"
            name="q"
            type="search"
            autoComplete="off"
            placeholder="Search your library…"
            aria-keyshortcuts="Control+K Meta+K"
            className="border-input bg-card placeholder:text-muted-foreground/75 focus-visible:border-ring focus-visible:ring-ring/30 h-9 w-full rounded-lg border pr-12 pl-9 text-sm shadow-xs outline-none focus-visible:ring-2"
          />
          <kbd className="border-border bg-muted text-muted-foreground pointer-events-none absolute right-2.5 hidden items-center rounded border px-1.5 font-sans text-[10px] font-medium lg:inline-flex">
            Ctrl K
          </kbd>
        </div>
      </form>

      <div className="flex items-center gap-1 sm:gap-1.5">
        {/* Quick save stays reachable on phones as a compact icon button. */}
        <Button
          size="sm"
          onClick={() => openSaveDialog()}
          className="size-10 p-0 sm:h-9 sm:w-auto sm:px-3"
          aria-label="Quick save a link"
        >
          <Plus />
          <span className="hidden lg:inline">Quick save</span>
        </Button>

        <ThemeToggle />

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              aria-label={`Open account menu for ${user.displayName}`}
              className="hover:ring-border focus-visible:ring-ring ml-0.5 flex size-9 cursor-pointer items-center justify-center rounded-full bg-gradient-to-br from-indigo-500/80 to-violet-600/80 text-xs font-semibold text-white ring-2 ring-transparent transition-shadow outline-none"
            >
              {getInitials(user.displayName)}
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-64">
            <DropdownMenuLabel className="flex flex-col gap-1 py-2">
              <span className="text-foreground truncate text-sm font-medium">
                {user.displayName}
              </span>
              <span className="text-muted-foreground truncate text-xs font-normal">
                {user.email}
              </span>
            </DropdownMenuLabel>
            <DropdownMenuSeparator />
            <DropdownMenuItem asChild>
              <Link href="/settings">
                <Settings />
                Settings
              </Link>
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              disabled={signingOut}
              onSelect={() => startSignOut(() => signOutAction())}
            >
              <LogOut />
              {signingOut ? "Signing out…" : "Sign out"}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </header>
  );
}
