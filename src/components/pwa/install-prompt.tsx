"use client";

import * as React from "react";
import { usePathname } from "next/navigation";
import { Download, X } from "lucide-react";

import { Button } from "@/components/ui/button";

const DISMISS_KEY = "mindvault.pwa.install-dismissed";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
}

function isStandaloneDisplay(): boolean {
  if (typeof window === "undefined") return false;
  const standalone = window.matchMedia("(display-mode: standalone)").matches;
  const iosStandalone = (navigator as Navigator & { standalone?: boolean }).standalone === true;
  return standalone || iosStandalone;
}

function wasInstallDismissed(): boolean {
  try {
    return window.localStorage.getItem(DISMISS_KEY) === "1";
  } catch {
    return false;
  }
}

function rememberInstallDismissed(): void {
  try {
    window.localStorage.setItem(DISMISS_KEY, "1");
  } catch {
    // Storage can be unavailable in private modes; the prompt still hides for this page view.
  }
}

/**
 * Shows an install banner only after the browser fires `beforeinstallprompt`,
 * which means installation is actually available. Dismissal is remembered so
 * the prompt does not reappear. No fake success message is ever shown; the
 * browser's own install UI handles acceptance and fires `appinstalled`.
 */
export function InstallPrompt() {
  const pathname = usePathname();
  const [promptEvent, setPromptEvent] = React.useState<BeforeInstallPromptEvent | null>(null);
  const [visible, setVisible] = React.useState(false);
  const [busy, setBusy] = React.useState(false);

  React.useEffect(() => {
    if (isStandaloneDisplay() || wasInstallDismissed()) return;

    const onBeforeInstallPrompt = (event: Event) => {
      event.preventDefault();
      setPromptEvent(event as BeforeInstallPromptEvent);
      setVisible(true);
    };
    const onAppInstalled = () => {
      setVisible(false);
      setPromptEvent(null);
    };

    window.addEventListener("beforeinstallprompt", onBeforeInstallPrompt);
    window.addEventListener("appinstalled", onAppInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onBeforeInstallPrompt);
      window.removeEventListener("appinstalled", onAppInstalled);
    };
  }, []);

  if (!visible || !promptEvent || pathname.startsWith("/share/") || pathname === "/offline") {
    return null;
  }

  const dismiss = () => {
    rememberInstallDismissed();
    setVisible(false);
    setPromptEvent(null);
  };

  const install = async () => {
    setBusy(true);
    try {
      await promptEvent.prompt();
      const choice = await promptEvent.userChoice;
      setPromptEvent(null);
      setVisible(false);
      if (choice.outcome !== "accepted") rememberInstallDismissed();
    } catch {
      setVisible(false);
    } finally {
      setBusy(false);
    }
  };

  return (
    <aside
      role="region"
      aria-label="Install MindVault"
      className="border-border bg-card text-card-foreground shadow-pop fixed right-4 bottom-24 left-4 z-50 flex flex-col gap-3 rounded-xl border p-4 sm:left-auto sm:w-full sm:max-w-sm md:bottom-6"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <p className="text-sm font-semibold">Install MindVault</p>
          <p className="text-muted-foreground text-xs leading-relaxed">
            Add the app to your device for a standalone window. MindVault still needs an internet
            connection to load your library.
          </p>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          onClick={dismiss}
          aria-label="Dismiss install prompt"
          className="size-8 shrink-0"
        >
          <X aria-hidden />
        </Button>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" onClick={install} disabled={busy}>
          <Download aria-hidden />
          {busy ? "Opening install prompt…" : "Install"}
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={dismiss}>
          Not now
        </Button>
      </div>
    </aside>
  );
}
