"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { PanelLeftClose, PanelLeftOpen, Settings } from "lucide-react";

import { Logo } from "@/components/brand/logo";
import { NavIcon } from "@/components/layout/nav-icons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { isActiveNavPath, settingsNavItem, sidebarNavSections } from "@/lib/site";
import { cn, getInitials } from "@/lib/utils";
import type { AppUser } from "@/types";

const STORAGE_KEY = "mindvault.sidebar.collapsed";

export function Sidebar({ user }: { user: AppUser }) {
  const pathname = usePathname();
  const [collapsed, setCollapsed] = React.useState(false);

  React.useEffect(() => {
    try {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setCollapsed(window.localStorage.getItem(STORAGE_KEY) === "1");
    } catch {
      // ignore storage errors
    }
  }, []);

  const toggle = () => {
    setCollapsed((current) => {
      const next = !current;
      try {
        window.localStorage.setItem(STORAGE_KEY, next ? "1" : "0");
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  const settingsActive = isActiveNavPath(pathname, settingsNavItem.href);

  return (
    <aside
      aria-label="Main navigation"
      data-collapsed={collapsed}
      className={cn(
        "border-sidebar-border bg-sidebar text-sidebar-foreground sticky top-0 hidden h-dvh shrink-0 flex-col border-r transition-[width] duration-200 ease-out md:flex",
        collapsed ? "w-[76px]" : "w-[268px]",
      )}
    >
      {/* Brand */}
      <div
        className={cn(
          "border-sidebar-border flex h-16 shrink-0 items-center border-b px-4",
          collapsed ? "justify-center px-0" : "justify-between",
        )}
      >
        <Logo collapsed={collapsed} />
      </div>

      {/* Navigation */}
      <nav className="flex flex-1 flex-col gap-5 overflow-x-hidden overflow-y-auto px-3 py-4">
        {sidebarNavSections.map((section) => (
          <div key={section.id} className="flex flex-col gap-1">
            {collapsed ? (
              <div className="bg-sidebar-border mx-auto mb-1 h-px w-8" aria-hidden />
            ) : (
              <p className="text-muted-foreground/80 px-3 pb-1 text-[10px] font-semibold tracking-[0.14em] uppercase">
                {section.label}
              </p>
            )}
            <ul className="flex flex-col gap-0.5">
              {section.items.map((item) => {
                const active = isActiveNavPath(pathname, item.href);
                const link = (
                  <Link
                    href={item.href}
                    aria-current={active ? "page" : undefined}
                    aria-label={collapsed ? item.label : undefined}
                    className={cn(
                      "group focus-visible:ring-ring relative flex h-9 items-center gap-3 rounded-lg px-3 text-sm transition-colors outline-none focus-visible:ring-2",
                      collapsed && "justify-center px-0",
                      active
                        ? "bg-sidebar-accent text-sidebar-foreground font-medium"
                        : "text-muted-foreground hover:bg-sidebar-accent/60 hover:text-sidebar-foreground",
                    )}
                  >
                    {active && (
                      <span
                        className="bg-primary absolute top-1/2 left-0 h-5 w-[3px] -translate-y-1/2 rounded-r-full"
                        aria-hidden
                      />
                    )}
                    <NavIcon
                      name={item.icon}
                      className={cn("size-[18px] shrink-0", active ? "text-primary" : "")}
                      aria-hidden
                    />
                    {!collapsed && <span className="truncate">{item.label}</span>}
                    {!collapsed && item.href === "/ask" && (
                      <Badge variant="violet" className="ml-auto px-1.5 text-[10px]">
                        Preview
                      </Badge>
                    )}
                  </Link>
                );

                return (
                  <li key={item.href}>
                    {collapsed ? (
                      <Tooltip>
                        <TooltipTrigger asChild>{link}</TooltipTrigger>
                        <TooltipContent side="right">{item.label}</TooltipContent>
                      </Tooltip>
                    ) : (
                      link
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>

      {/* Footer */}
      <div
        className={cn(
          "border-sidebar-border flex shrink-0 flex-col gap-2 border-t p-3",
          collapsed && "items-center",
        )}
      >
        {collapsed ? (
          <Tooltip>
            <TooltipTrigger asChild>
              <Link
                href={settingsNavItem.href}
                aria-label="Settings"
                aria-current={settingsActive ? "page" : undefined}
                className={cn(
                  "focus-visible:ring-ring flex size-9 items-center justify-center rounded-lg transition-colors outline-none focus-visible:ring-2",
                  settingsActive
                    ? "bg-sidebar-accent text-sidebar-foreground"
                    : "text-muted-foreground hover:bg-sidebar-accent/60 hover:text-sidebar-foreground",
                )}
              >
                <Settings className={cn("size-[18px]", settingsActive && "text-primary")} />
              </Link>
            </TooltipTrigger>
            <TooltipContent side="right">Settings</TooltipContent>
          </Tooltip>
        ) : (
          <Link
            href={settingsNavItem.href}
            aria-current={settingsActive ? "page" : undefined}
            className={cn(
              "focus-visible:ring-ring flex h-9 items-center gap-3 rounded-lg px-3 text-sm transition-colors outline-none focus-visible:ring-2",
              settingsActive
                ? "bg-sidebar-accent text-sidebar-foreground font-medium"
                : "text-muted-foreground hover:bg-sidebar-accent/60 hover:text-sidebar-foreground",
            )}
          >
            <Settings className={cn("size-[18px]", settingsActive && "text-primary")} />
            Settings
          </Link>
        )}

        {!collapsed && (
          <div className="border-sidebar-border bg-background/40 flex items-center gap-2.5 rounded-lg border px-3 py-2.5">
            <span className="bg-accent text-accent-foreground flex size-8 shrink-0 items-center justify-center rounded-full text-xs font-semibold">
              {getInitials(user.displayName)}
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-sidebar-foreground truncate text-xs font-medium">
                {user.displayName}
              </p>
              <p className="text-muted-foreground truncate text-[10px]">{user.email}</p>
            </div>
          </div>
        )}

        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size={collapsed ? "icon" : "sm"}
              onClick={toggle}
              aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
              aria-expanded={!collapsed}
              className={cn("text-muted-foreground", collapsed ? "" : "w-full justify-start")}
            >
              {collapsed ? <PanelLeftOpen /> : <PanelLeftClose />}
              {!collapsed && <span>Collapse sidebar</span>}
            </Button>
          </TooltipTrigger>
          <TooltipContent side={collapsed ? "right" : "top"}>
            {collapsed ? "Expand sidebar" : "Collapse sidebar"}
          </TooltipContent>
        </Tooltip>
      </div>
    </aside>
  );
}
