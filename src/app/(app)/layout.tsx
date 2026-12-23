import * as React from "react";
import { redirect } from "next/navigation";

import { Logo } from "@/components/brand/logo";
import { AppShell } from "@/components/layout/app-shell";
import { LibraryProvider } from "@/features/library/library-provider";
import { getCollections, getTags } from "@/features/library/queries";
import { getCurrentUser } from "@/lib/auth/server";
import { isSupabaseConfigured } from "@/lib/supabase/config";

/**
 * Layout for every protected application page.
 *
 * Verifies the session on the server with supabase.auth.getClaims(). The proxy
 * also guards these routes, so this check is a second line of defense.
 */
export default async function AppLayout({ children }: { children: React.ReactNode }) {
  if (!isSupabaseConfigured()) {
    return (
      <div className="flex min-h-dvh items-center justify-center px-4 py-10">
        <div className="border-border bg-card shadow-card flex max-w-lg flex-col gap-4 rounded-2xl border p-7">
          <Logo />
          <h1 className="text-xl font-semibold tracking-tight">Supabase is not configured</h1>
          <p className="text-muted-foreground text-sm leading-relaxed">
            MindVault needs a Supabase project to sign you in. Copy <code>.env.example</code> to{" "}
            <code>.env.local</code> and set <code>NEXT_PUBLIC_SUPABASE_URL</code> and{" "}
            <code>NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY</code>, then restart the dev server. Database
            migrations must also be applied; see the README.
          </p>
        </div>
      </div>
    );
  }

  const user = await getCurrentUser();
  if (!user) {
    redirect("/login");
  }

  // Collections and tags are small lists used by filters, dialogs and labels.
  // Resource lists are loaded per page with server-side filters and paging.
  const [collections, tags] = await Promise.all([getCollections(), getTags()]);

  return (
    <LibraryProvider collections={collections} tags={tags}>
      <AppShell user={user}>{children}</AppShell>
    </LibraryProvider>
  );
}
