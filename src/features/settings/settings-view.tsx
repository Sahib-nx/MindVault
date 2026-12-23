"use client";

import * as React from "react";
import {
  Check,
  Download,
  Info,
  Lock,
  Monitor,
  Moon,
  Shield,
  Sparkles,
  Sun,
  User,
} from "lucide-react";
import { useTheme } from "next-themes";
import { toast } from "sonner";

import { Logo } from "@/components/brand/logo";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ProfileForm } from "@/features/auth/profile-form";
import { SignOutButton } from "@/features/auth/sign-out-button";
import { AiProvidersPanel } from "@/features/settings/ai-providers-panel";
import { EmbeddingStatusCard } from "@/features/settings/embedding-status-card";
import type { AISettingsSummary } from "@/lib/ai/types";
import type { EmbeddingSettingsSummary } from "@/lib/embeddings/types";
import { siteConfig } from "@/lib/site";
import { cn, getInitials } from "@/lib/utils";
import type { AppUser } from "@/types";

const themeOptions = [
  {
    value: "dark",
    label: "Dark",
    description: "Midnight surfaces with violet accents. Default.",
    icon: Moon,
    previewClass: "bg-[oklch(0.145_0.012_278)]",
    barClass: "bg-[oklch(0.185_0.014_278)]",
    dotClass: "bg-[oklch(0.63_0.2_287)]",
  },
  {
    value: "light",
    label: "Light",
    description: "Soft off-white surfaces with clean white cards.",
    icon: Sun,
    previewClass: "bg-[oklch(0.977_0.004_280)]",
    barClass: "bg-white",
    dotClass: "bg-[oklch(0.53_0.21_286)]",
  },
  {
    value: "system",
    label: "System",
    description: "Follow the theme set on your device.",
    icon: Monitor,
    previewClass: "bg-gradient-to-r from-[oklch(0.977_0.004_280)] to-[oklch(0.145_0.012_278)]",
    barClass: "bg-[oklch(0.185_0.014_278)]/80",
    dotClass: "bg-[oklch(0.63_0.2_287)]",
  },
] as const;

function PlannedRow({
  label,
  value,
  phase,
  description,
}: {
  label: string;
  value: string;
  phase: string;
  description: string;
}) {
  return (
    <div className="flex flex-col gap-0.5 py-3 sm:flex-row sm:items-start sm:justify-between sm:gap-6">
      <div className="min-w-0">
        <dt className="text-sm font-medium">{label}</dt>
        <dd className="text-muted-foreground mt-0.5 max-w-lg text-xs leading-relaxed">
          {description}
        </dd>
      </div>
      <div className="flex shrink-0 items-center gap-2 sm:flex-col sm:items-end">
        <span className="text-muted-foreground text-sm">{value}</span>
        <Badge variant="outline">{phase}</Badge>
      </div>
    </div>
  );
}

export function SettingsView({
  user,
  initialAiSummary,
  initialEmbeddingSummary,
}: {
  user: AppUser;
  initialAiSummary: AISettingsSummary;
  initialEmbeddingSummary: EmbeddingSettingsSummary;
}) {
  const { theme, setTheme } = useTheme();
  const [mounted, setMounted] = React.useState(false);

  React.useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setMounted(true);
  }, []);

  const currentTheme = mounted ? (theme ?? "system") : "system";

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-2xl font-semibold tracking-tight sm:text-[1.75rem]">Settings</h2>
          <Badge variant="secondary">v{siteConfig.version}</Badge>
        </div>
        <p className="text-muted-foreground max-w-2xl text-sm leading-relaxed sm:text-[15px]">
          Choose your theme, manage secure AI provider keys and embeddings, review your account and
          export your library. AI features stay optional until you add your own provider key;
          keyword search always works without one.
        </p>
      </div>

      <Tabs defaultValue="appearance" className="gap-5">
        <TabsList className="justify-start">
          <TabsTrigger value="appearance">
            <Sun />
            Appearance
          </TabsTrigger>
          <TabsTrigger value="ai">
            <Sparkles />
            AI Providers
          </TabsTrigger>
          <TabsTrigger value="account">
            <User />
            Account
          </TabsTrigger>
          <TabsTrigger value="privacy">
            <Shield />
            Privacy
          </TabsTrigger>
          <TabsTrigger value="about">
            <Info />
            About
          </TabsTrigger>
        </TabsList>

        {/* Appearance */}
        <TabsContent value="appearance">
          <Card>
            <CardHeader>
              <CardTitle>Theme</CardTitle>
              <CardDescription>
                Choose how MindVault looks. Your choice is saved on this device.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div role="radiogroup" aria-label="Theme" className="grid gap-3 sm:grid-cols-3">
                {themeOptions.map((option) => {
                  const active = currentTheme === option.value;
                  const Icon = option.icon;
                  return (
                    <button
                      key={option.value}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      onClick={() => {
                        setTheme(option.value);
                        toast.success(`Theme set to ${option.label}`, {
                          description: option.description,
                        });
                      }}
                      className={cn(
                        "group focus-visible:ring-ring relative flex cursor-pointer flex-col rounded-xl border p-3 text-left transition-[border-color,box-shadow] outline-none focus-visible:ring-2",
                        active
                          ? "border-primary bg-primary/6 shadow-card ring-primary/40 ring-1"
                          : "border-border bg-background/40 hover:border-primary/35 hover:bg-accent/40",
                      )}
                    >
                      <span
                        aria-hidden
                        className={cn(
                          "mb-3 flex h-20 w-full flex-col justify-end gap-1.5 overflow-hidden rounded-lg border border-black/10 p-2.5",
                          option.previewClass,
                        )}
                      >
                        <span className={cn("h-2 w-10 rounded-full", option.dotClass)} />
                        <span className={cn("h-7 w-full rounded-md", option.barClass)} />
                      </span>
                      <span className="flex items-center justify-between gap-2">
                        <span className="flex items-center gap-2 text-sm font-medium">
                          <Icon className="text-muted-foreground size-4" aria-hidden />
                          {option.label}
                        </span>
                        {active && (
                          <span className="bg-primary text-primary-foreground flex size-5 items-center justify-center rounded-full">
                            <Check className="size-3" aria-hidden />
                          </span>
                        )}
                      </span>
                      <span className="text-muted-foreground mt-1 text-xs leading-relaxed">
                        {option.description}
                      </span>
                    </button>
                  );
                })}
              </div>
              <p className="text-muted-foreground mt-4 text-xs">
                You can also switch themes from the toggle in the top bar. Dark is the default
                theme.
              </p>
            </CardContent>
          </Card>
        </TabsContent>

        {/* AI Providers */}
        <TabsContent value="ai" className="flex flex-col gap-4">
          <AiProvidersPanel initialSummary={initialAiSummary} />
          <EmbeddingStatusCard initialSummary={initialEmbeddingSummary} />
        </TabsContent>

        {/* Account */}
        <TabsContent value="account" className="flex flex-col gap-4">
          <Card>
            <CardHeader>
              <CardTitle>Account</CardTitle>
              <CardDescription>
                You are signed in with Supabase Auth. Your profile is stored in the database and
                visible only to you.
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-5">
              <div className="border-border bg-background/40 flex items-center gap-3 rounded-xl border p-4">
                <span className="bg-accent text-accent-foreground flex size-11 shrink-0 items-center justify-center rounded-full text-sm font-semibold">
                  {getInitials(user.displayName)}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{user.displayName}</p>
                  <p className="text-muted-foreground truncate text-xs">{user.email}</p>
                </div>
                <Badge variant="secondary">Signed in</Badge>
              </div>
              <dl className="divide-border divide-y">
                <PlannedRow
                  label="Email address"
                  value={user.email || "Not set"}
                  phase="Sign-in"
                  description="Your email is the sign-in address for this account. Changing it arrives in a later phase."
                />
                <PlannedRow
                  label="Display name"
                  value="Editable below"
                  phase="Active"
                  description="Your display name appears in the top bar and sidebar."
                />
                <PlannedRow
                  label="Avatar"
                  value="Initials"
                  phase="Later phase"
                  description="Upload a profile picture. Until then, your initials are shown."
                />
              </dl>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Profile</CardTitle>
              <CardDescription>Update how your name appears in MindVault.</CardDescription>
            </CardHeader>
            <CardContent>
              <ProfileForm displayName={user.displayName} />
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Session</CardTitle>
              <CardDescription>
                Sign out on this device. You can sign in again at any time.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <SignOutButton />
            </CardContent>
          </Card>
        </TabsContent>

        {/* Privacy */}
        <TabsContent value="privacy">
          <Card>
            <CardHeader>
              <CardTitle>Privacy and sharing</CardTitle>
              <CardDescription>
                Your library is designed to stay private by default. These controls arrive with the
                features they protect.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <dl className="divide-border divide-y">
                <PlannedRow
                  label="Database library visibility"
                  value="Private"
                  phase="Active"
                  description="Row-level security keeps every database record visible only to its owner."
                />
                <PlannedRow
                  label="Share collections with a link"
                  value="Off"
                  phase="Later phase"
                  description="Share a read-only view of a collection. You can turn it off at any time."
                />
                <PlannedRow
                  label="Export your library"
                  value="JSON and CSV"
                  phase="Active"
                  description="Download your own resources, collections, tags, notes, highlights and reminders. API keys are never included."
                />
                <PlannedRow
                  label="Delete your account and data"
                  value="Not available"
                  phase="Later phase"
                  description="Permanently remove your account and everything stored with it."
                />
              </dl>
              <div className="border-border bg-background/50 mt-4 flex flex-col gap-3 rounded-lg border p-4">
                <div>
                  <p className="text-sm font-medium">Export your library</p>
                  <p className="text-muted-foreground mt-1 text-xs leading-relaxed">
                    JSON keeps every record and relationship. CSV is a flat resource list that opens
                    in a spreadsheet. Only your own data is included, and no credential is ever
                    exported.
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button asChild variant="outline" size="sm">
                    <a href="/api/export?format=json" download>
                      <Download />
                      Export JSON
                    </a>
                  </Button>
                  <Button asChild variant="outline" size="sm">
                    <a href="/api/export?format=csv" download>
                      <Download />
                      Export CSV
                    </a>
                  </Button>
                </div>
              </div>

              <p className="border-border bg-background/50 text-muted-foreground mt-4 flex items-start gap-2 rounded-lg border p-3 text-xs leading-relaxed">
                <Lock className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                Your account is protected by Supabase Auth. Your resources, collections and tags are
                stored in your private Supabase library and protected by row-level security.
              </p>
            </CardContent>
          </Card>
        </TabsContent>

        {/* About */}
        <TabsContent value="about">
          <Card>
            <CardHeader className="gap-3">
              <Logo />
              <div>
                <CardTitle>About MindVault</CardTitle>
                <CardDescription className="mt-1">{siteConfig.tagline}</CardDescription>
              </div>
            </CardHeader>
            <CardContent className="flex flex-col gap-5">
              <p className="text-muted-foreground text-sm leading-relaxed">
                MindVault is a personal knowledge library. Save useful things from anywhere on the
                internet — videos, reels, articles, PDFs and books — then find them when you need
                them.
              </p>
              <Separator />
              <dl className="grid grid-cols-1 gap-4 text-sm sm:grid-cols-2">
                <div>
                  <dt className="text-muted-foreground text-xs font-medium tracking-wide uppercase">
                    Version
                  </dt>
                  <dd className="mt-1 font-medium">{siteConfig.version}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground text-xs font-medium tracking-wide uppercase">
                    Current phase
                  </dt>
                  <dd className="mt-1 font-medium">{siteConfig.phase}</dd>
                </div>
                <div className="sm:col-span-2">
                  <dt className="text-muted-foreground text-xs font-medium tracking-wide uppercase">
                    Built with
                  </dt>
                  <dd className="text-muted-foreground mt-1 leading-relaxed">
                    Next.js (App Router), React, TypeScript, Tailwind CSS, shadcn/ui components,
                    Radix UI, Lucide icons, React Hook Form, Zod and Sonner.
                  </dd>
                </div>
              </dl>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}
