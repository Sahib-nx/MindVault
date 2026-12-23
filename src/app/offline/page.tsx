import type { Metadata } from "next";
import Link from "next/link";
import { WifiOff } from "lucide-react";

import { PublicShell } from "@/components/layout/public-shell";
import { OfflineRetryButton } from "@/components/pwa/offline-retry-button";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";

export const metadata: Metadata = {
  title: "You're offline",
  robots: { index: false, follow: false, nocache: true },
};

export default function OfflinePage() {
  return (
    <PublicShell>
      <Card className="w-full max-w-lg">
        <CardHeader className="items-center text-center">
          <div className="bg-accent text-accent-foreground mb-2 flex size-12 items-center justify-center rounded-2xl">
            <WifiOff className="size-6" aria-hidden />
          </div>
          <h1 className="text-2xl font-semibold tracking-tight">You&apos;re offline</h1>
        </CardHeader>
        <CardContent className="flex flex-col items-center gap-4 text-center">
          <p className="text-muted-foreground text-sm leading-relaxed">
            MindVault needs an internet connection to load your library, search, Ask MindVault,
            shared links and settings. Your saved resources are not stored on this device for
            offline reading, so no private library content is cached here.
          </p>
          <div className="flex flex-wrap justify-center gap-2">
            <OfflineRetryButton />
            <Button asChild>
              <Link href="/">Open MindVault</Link>
            </Button>
          </div>
          <p className="text-muted-foreground text-xs leading-relaxed">
            When you reconnect, open MindVault and sign in again if your session has ended.
          </p>
        </CardContent>
      </Card>
    </PublicShell>
  );
}
