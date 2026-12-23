"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Menu, MoreHorizontal } from "lucide-react";

import { Logo } from "@/components/brand/logo";
import { NavIcon } from "@/components/layout/nav-icons";
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import {
  isActiveNavPath,
  mobilePrimaryNavItems,
  mobileSecondaryNavSections,
  navSections,
  type NavItem,
} from "@/lib/site";
import { cn, getInitials } from "@/lib/utils";
import type { AppUser } from "@/types";

function drawerLinkClass(active: boolean): string {
  return cn(
    "focus-visible:ring-ring flex h-11 items-center gap-3 rounded-lg px-3 text-sm transition-colors outline-none focus-visible:ring-2",
    active
      ? "bg-sidebar-accent text-sidebar-foreground font-medium"
      : "text-muted-foreground hover:bg-sidebar-accent/60 hover:text-sidebar-foreground",
  );
}

function DrawerNavLink({ item, active }: { item: NavItem; active: boolean }) {
  return (
    <SheetClose asChild>
      <Link
        href={item.href}
        aria-current={active ? "page" : undefined}
        className={drawerLinkClass(active)}
      >
        <NavIcon
          name={item.icon}
          className={cn("size-[18px] shrink-0", active && "text-primary")}
          aria-hidden
        />
        <span className="truncate">{item.label}</span>
      </Link>
    </SheetClose>
  );
}

function DrawerSectionHeading({ children }: { children: React.ReactNode }) {
  return (
    <p className="text-muted-foreground px-2 pb-1 text-[10px] font-semibold tracking-[0.14em] uppercase">
      {children}
    </p>
  );
}

function AccountSummary({ user }: { user: AppUser }) {
  return (
    <div className="flex items-center gap-3">
      <span className="bg-accent text-accent-foreground flex size-9 shrink-0 items-center justify-center rounded-full text-xs font-semibold">
        {getInitials(user.displayName)}
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium">{user.displayName}</p>
        <p className="text-muted-foreground truncate text-xs">{user.email}</p>
      </div>
    </div>
  );
}

/** Mobile bottom navigation: 4 primary destinations + a "More" drawer. */
export function MobileBottomNav({ user }: { user: AppUser }) {
  const pathname = usePathname();
  const [moreOpen, setMoreOpen] = React.useState(false);

  const primary = mobilePrimaryNavItems;
  // "More" is active on every destination that is not in the bottom bar.
  const moreActive = !primary.some((item) => isActiveNavPath(pathname, item.href));

  return (
    <nav
      aria-label="Mobile navigation"
      className="border-border bg-background/92 fixed inset-x-0 bottom-0 z-40 border-t backdrop-blur-md md:hidden"
      style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
    >
      <ul className="grid grid-cols-5">
        {primary.map((item) => {
          const active = isActiveNavPath(pathname, item.href);
          const shortLabel = item.mobileLabel ?? item.label;
          return (
            <li key={item.href} className="min-w-0">
              <Link
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "focus-visible:ring-ring flex h-16 min-h-11 flex-col items-center justify-center gap-1 text-[11px] font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-inset",
                  active ? "text-primary" : "text-muted-foreground active:text-foreground",
                )}
              >
                <span
                  className={cn(
                    "flex h-7 w-12 items-center justify-center rounded-full transition-colors",
                    active && "bg-primary/12",
                  )}
                >
                  <NavIcon name={item.icon} className="size-[19px]" aria-hidden />
                </span>
                <span className="max-w-full truncate px-1">{shortLabel}</span>
              </Link>
            </li>
          );
        })}
        <li className="min-w-0">
          <Sheet open={moreOpen} onOpenChange={setMoreOpen}>
            <SheetTrigger asChild>
              <button
                type="button"
                className={cn(
                  "focus-visible:ring-ring flex h-16 min-h-11 w-full cursor-pointer flex-col items-center justify-center gap-1 text-[11px] font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-inset",
                  moreActive ? "text-primary" : "text-muted-foreground active:text-foreground",
                )}
                aria-label="More navigation"
                aria-expanded={moreOpen}
              >
                <span
                  className={cn(
                    "flex h-7 w-12 items-center justify-center rounded-full transition-colors",
                    moreActive && "bg-primary/12",
                  )}
                >
                  <MoreHorizontal className="size-[19px]" aria-hidden />
                </span>
                <span className="max-w-full truncate px-1">More</span>
              </button>
            </SheetTrigger>
            <SheetContent side="right" className="p-0">
              <div className="border-sidebar-border flex h-16 items-center border-b pr-12 pl-5">
                <SheetTitle asChild>
                  <div>
                    <Logo />
                  </div>
                </SheetTitle>
              </div>
              <SheetDescription className="sr-only">
                All MindVault destinations and account details.
              </SheetDescription>
              <div className="flex flex-1 flex-col gap-4 overflow-y-auto p-4">
                <nav aria-label="More pages" className="flex flex-col gap-4">
                  {mobileSecondaryNavSections.map((section) => (
                    <div key={section.id} className="flex flex-col gap-1">
                      <DrawerSectionHeading>{section.label}</DrawerSectionHeading>
                      <ul className="flex flex-col gap-0.5">
                        {section.items.map((item) => (
                          <li key={item.href}>
                            <DrawerNavLink
                              item={item}
                              active={isActiveNavPath(pathname, item.href)}
                            />
                          </li>
                        ))}
                      </ul>
                    </div>
                  ))}
                </nav>
                <div className="border-sidebar-border mt-auto rounded-xl border p-3">
                  <AccountSummary user={user} />
                </div>
              </div>
            </SheetContent>
          </Sheet>
        </li>
      </ul>
    </nav>
  );
}

/** Hamburger button + full navigation drawer shown in the mobile top bar. */
export function MobileNavDrawer({ user }: { user: AppUser }) {
  const pathname = usePathname();
  const [open, setOpen] = React.useState(false);

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <button
          type="button"
          aria-label="Open navigation"
          className="text-foreground/80 hover:bg-accent hover:text-accent-foreground focus-visible:ring-ring inline-flex size-9 cursor-pointer items-center justify-center rounded-lg transition-colors focus-visible:ring-2 focus-visible:outline-none md:hidden"
        >
          <Menu className="size-5" aria-hidden />
        </button>
      </SheetTrigger>
      <SheetContent side="left" className="p-0">
        <div className="border-sidebar-border flex h-16 items-center border-b px-5">
          <SheetTitle asChild>
            <div>
              <Logo />
            </div>
          </SheetTitle>
        </div>
        <SheetDescription className="sr-only">All MindVault pages.</SheetDescription>
        <div className="flex-1 overflow-y-auto p-3">
          <nav aria-label="All pages" className="flex flex-col gap-4">
            {navSections.map((section) => (
              <div key={section.id} className="flex flex-col gap-1">
                <DrawerSectionHeading>{section.label}</DrawerSectionHeading>
                <ul className="flex flex-col gap-0.5">
                  {section.items.map((item) => (
                    <li key={item.href}>
                      <DrawerNavLink item={item} active={isActiveNavPath(pathname, item.href)} />
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </nav>
        </div>
        <div className="border-sidebar-border border-t p-4">
          <AccountSummary user={user} />
        </div>
      </SheetContent>
    </Sheet>
  );
}
