import * as React from "react";

import { MobileBottomNav } from "@/components/layout/mobile-nav";
import { Sidebar } from "@/components/layout/sidebar";
import { Topbar } from "@/components/layout/topbar";
import { CreateCollectionDialog } from "@/features/collections/create-collection-dialog";
import { SaveResourceDialog } from "@/features/library/save-resource-dialog";
import type { AppUser } from "@/types";

export function AppShell({ children, user }: { children: React.ReactNode; user: AppUser }) {
  return (
    <div className="flex min-h-dvh w-full">
      <a
        href="#main-content"
        className="bg-primary text-primary-foreground sr-only z-50 rounded-lg px-4 py-2 text-sm font-medium focus:not-sr-only focus:fixed focus:top-3 focus:left-3"
      >
        Skip to main content
      </a>
      <Sidebar user={user} />
      <div className="flex min-w-0 flex-1 flex-col">
        <Topbar user={user} />
        <main
          id="main-content"
          className="mx-auto w-full max-w-[1440px] flex-1 px-4 pt-6 pb-28 sm:px-6 md:px-8 md:pb-12"
        >
          {children}
        </main>
      </div>
      <MobileBottomNav user={user} />
      <SaveResourceDialog />
      <CreateCollectionDialog />
    </div>
  );
}
