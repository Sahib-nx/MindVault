"use client";

import * as React from "react";
import { ThemeProvider } from "next-themes";

import { InstallPrompt } from "@/components/pwa/install-prompt";
import { PwaManager } from "@/components/pwa/pwa-manager";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";

export function Providers({ children }: { children: React.ReactNode }) {
  return (
    <ThemeProvider attribute="class" defaultTheme="dark" enableSystem disableTransitionOnChange>
      <TooltipProvider>
        {children}
        <PwaManager />
        <InstallPrompt />
        <Toaster />
      </TooltipProvider>
    </ThemeProvider>
  );
}
