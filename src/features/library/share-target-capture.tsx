"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CheckCircle2, ExternalLink, Loader2, RefreshCw, Share2 } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { saveResourceAction } from "@/features/library/actions";
import { useLibrary } from "@/features/library/library-provider";
import { scheduleShareTargetAutoSave } from "@/features/library/share-target-auto-save";
import { extractFirstUrl, sharedTextWithoutUrl } from "@/lib/capture/extract-core";

interface ShareTargetCaptureProps {
  title: string;
  text: string;
  url: string;
}

type CaptureState =
  | { status: "saving" }
  | { status: "saved"; id: string; title: string }
  | { status: "duplicate"; id: string; title: string; url: string }
  | { status: "missing" }
  | { status: "error"; message: string };

/**
 * Landing flow for the PWA share target. A shared link is saved immediately
 * through the same validated server action as the quick-save dialog; safe
 * extraction and AI organization then run in the background.
 */
export function ShareTargetCapture({ title, text, url }: ShareTargetCaptureProps) {
  const router = useRouter();
  const { openSaveDialog } = useLibrary();

  const sharedUrl = React.useMemo(
    () => extractFirstUrl(url) ?? extractFirstUrl(text) ?? extractFirstUrl(title),
    [title, text, url],
  );

  const sharedTitle = React.useMemo(() => {
    const trimmed = title.trim().slice(0, 500);
    if (!trimmed || trimmed === sharedUrl) return undefined;
    return trimmed;
  }, [title, sharedUrl]);

  const sharedDescription = React.useMemo(() => {
    const leftover = sharedTextWithoutUrl(text, sharedUrl);
    if (!leftover || (sharedTitle && leftover === sharedTitle)) return undefined;
    return leftover.slice(0, 5000);
  }, [text, sharedUrl, sharedTitle]);

  const [state, setState] = React.useState<CaptureState>(() =>
    sharedUrl ? { status: "saving" } : { status: "missing" },
  );
  const startedRef = React.useRef(false);

  const save = React.useCallback(async () => {
    if (!sharedUrl) {
      setState({ status: "missing" });
      return;
    }
    setState({ status: "saving" });
    try {
      const result = await saveResourceAction({
        url: sharedUrl,
        title: sharedTitle,
        description: sharedDescription,
        captureSource: "share_target",
      });
      if (result.ok && result.data) {
        setState({ status: "saved", id: result.data.id, title: result.data.title });
        toast.success("Saved to your library", {
          description: "AI organization runs in the background.",
        });
        router.refresh();
        return;
      }
      if (result.code === "duplicate" && result.existing) {
        setState({
          status: "duplicate",
          id: result.existing.id,
          title: result.existing.title,
          url: result.existing.url,
        });
        return;
      }
      setState({
        status: "error",
        message: result.error ?? "Could not save this link. Try again.",
      });
    } catch {
      setState({
        status: "error",
        message: "Could not reach the library service. Check your connection and try again.",
      });
    }
  }, [sharedDescription, sharedTitle, sharedUrl, router]);

  React.useEffect(() => {
    return scheduleShareTargetAutoSave(
      startedRef,
      Boolean(sharedUrl),
      () => {
        void save();
      },
      {
        setTimeout: (handler, timeout) => window.setTimeout(handler, timeout),
        clearTimeout: (handle) => window.clearTimeout(handle),
      },
    );
  }, [save, sharedUrl]);

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-4">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Share2 className="text-primary size-5" aria-hidden />
            Share to MindVault
          </CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {sharedUrl && (
            <p className="text-muted-foreground truncate text-sm" title={sharedUrl}>
              {sharedUrl}
            </p>
          )}

          {state.status === "saving" && (
            <div role="status" aria-live="polite" className="flex items-center gap-3 text-sm">
              <Loader2 className="text-primary size-4 animate-spin" aria-hidden />
              Saving to your library…
            </div>
          )}

          {state.status === "saved" && (
            <div role="status" aria-live="polite" className="flex flex-col gap-3">
              <p className="flex items-start gap-2 text-sm font-medium">
                <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-emerald-500" aria-hidden />
                Saved. Safe metadata extraction and AI organization run in the background.
              </p>
              <p className="text-muted-foreground text-sm">{state.title} was added as unread.</p>
              <div className="flex flex-wrap gap-2">
                <Button asChild>
                  <Link href={`/resources/${state.id}`}>View resource</Link>
                </Button>
                <Button variant="outline" asChild>
                  <Link href="/resources">Go to library</Link>
                </Button>
              </div>
            </div>
          )}

          {state.status === "duplicate" && (
            <div role="alert" className="flex flex-col gap-3">
              <p className="text-sm font-medium">This link is already in your library.</p>
              <p className="text-muted-foreground truncate text-sm">{state.title}</p>
              <div className="flex flex-wrap gap-2">
                <Button asChild>
                  <Link href={`/resources/${state.id}`}>View existing</Link>
                </Button>
                <Button variant="outline" asChild>
                  <a href={state.url} target="_blank" rel="noreferrer noopener">
                    <ExternalLink />
                    Open original
                  </a>
                </Button>
              </div>
            </div>
          )}

          {state.status === "missing" && (
            <div role="alert" className="flex flex-col gap-3">
              <p className="text-sm font-medium">
                This share did not include a link MindVault can save.
              </p>
              <p className="text-muted-foreground text-sm">
                Share a link, or paste one into the quick-save dialog.
              </p>
              <div className="flex flex-wrap gap-2">
                <Button
                  onClick={() => {
                    openSaveDialog();
                    router.push("/resources");
                  }}
                >
                  Open quick save
                </Button>
                <Button variant="outline" asChild>
                  <Link href="/resources">Go to library</Link>
                </Button>
              </div>
            </div>
          )}

          {state.status === "error" && (
            <div role="alert" className="flex flex-col gap-3">
              <p className="text-destructive text-sm font-medium">{state.message}</p>
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" onClick={() => void save()}>
                  <RefreshCw />
                  Try again
                </Button>
                <Button variant="ghost" asChild>
                  <Link href="/resources">Go to library</Link>
                </Button>
              </div>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
