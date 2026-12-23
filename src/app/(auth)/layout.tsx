import * as React from "react";
import { CircleCheck, ShieldCheck, Sparkles } from "lucide-react";

import { Logo } from "@/components/brand/logo";
import { ThemeToggle } from "@/components/shared/theme-toggle";
import { isSupabaseConfigured } from "@/lib/supabase/config";

const highlights = [
  {
    icon: Sparkles,
    title: "One calm place for everything",
    description: "Videos, reels, articles, PDFs and books — saved and easy to find.",
  },
  {
    icon: ShieldCheck,
    title: "Private by design",
    description: "Your library belongs to your account. Database rules keep it that way.",
  },
  {
    icon: CircleCheck,
    title: "Built for focus",
    description: "Collections, learning progress and notes that keep your goals in view.",
  },
];

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  const configured = isSupabaseConfigured();

  return (
    <div className="grid min-h-dvh w-full lg:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)]">
      {/* Brand panel (desktop) */}
      <aside className="bg-sidebar border-sidebar-border bg-dot-grid relative hidden overflow-hidden border-r p-10 lg:flex lg:flex-col xl:p-14">
        <div
          aria-hidden
          className="pointer-events-none absolute -top-32 -left-24 size-96 rounded-full bg-[radial-gradient(circle,var(--primary)_0%,transparent_65%)] opacity-20 blur-2xl"
        />
        <div className="relative">
          <Logo />
        </div>

        <div className="relative mt-auto flex max-w-md flex-col gap-5 py-10">
          <h2 className="text-balance-title text-4xl leading-tight font-semibold tracking-tight">
            Save anything once.
            <span className="text-primary font-display block text-5xl leading-[1.05] font-normal italic">
              Find it when you need it.
            </span>
          </h2>
          <p className="text-muted-foreground text-sm leading-relaxed sm:text-[15px]">
            MindVault is your personal internet library. Keep the good things you find, and get them
            back at the right moment.
          </p>
        </div>

        <ul className="relative mt-auto flex flex-col gap-4">
          {highlights.map((item) => (
            <li key={item.title} className="flex items-start gap-3">
              <span className="bg-accent text-accent-foreground flex size-9 shrink-0 items-center justify-center rounded-lg">
                <item.icon className="size-4" aria-hidden />
              </span>
              <div>
                <p className="text-sm font-medium">{item.title}</p>
                <p className="text-muted-foreground mt-0.5 text-xs leading-relaxed">
                  {item.description}
                </p>
              </div>
            </li>
          ))}
        </ul>
      </aside>

      {/* Form panel */}
      <div className="flex min-h-dvh flex-col">
        <header className="flex h-16 shrink-0 items-center justify-between px-4 sm:px-6">
          <div className="lg:hidden">
            <Logo />
          </div>
          <div className="ml-auto">
            <ThemeToggle />
          </div>
        </header>

        <main className="flex flex-1 flex-col items-center justify-center gap-5 px-4 py-8 sm:px-8">
          {!configured && (
            <p
              role="alert"
              className="border-destructive/30 bg-destructive/8 text-destructive w-full max-w-md rounded-lg border px-3 py-2.5 text-sm leading-relaxed"
            >
              Supabase is not configured yet. Add NEXT_PUBLIC_SUPABASE_URL and
              NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY to .env.local, then restart the dev server.
            </p>
          )}
          {children}
        </main>

        <footer className="text-muted-foreground px-4 pb-6 text-center text-xs sm:px-6">
          MindVault · Save anything once. Find it whenever you need it.
        </footer>
      </div>
    </div>
  );
}
