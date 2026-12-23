"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Check, Copy, Loader2, Share2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { createResourceShareAction, revokeResourceShareAction } from "@/features/sharing/actions";
import {
  SHARE_EXPIRY_OPTIONS,
  getShareStatus,
  shareExpiryDaysFromOption,
} from "@/features/sharing/share-core";
import { ShareStatusBadge } from "@/features/sharing/share-status-badge";
import type { ResourceShareSummary } from "@/features/sharing/types";
import { formatDate } from "@/lib/utils";

interface ResourceSharePanelProps {
  resourceId: string;
  initialShares: ResourceShareSummary[];
}

export function ResourceSharePanel({ resourceId, initialShares }: ResourceSharePanelProps) {
  const router = useRouter();
  const [shares, setShares] = React.useState<ResourceShareSummary[]>(initialShares);
  const [expiryOption, setExpiryOption] = React.useState("never");
  const [pending, startTransition] = React.useTransition();
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);
  const [createdLink, setCreatedLink] = React.useState<{
    shareId: string;
    url: string;
    expiresAt: string | null;
  } | null>(null);
  const [copyStatus, setCopyStatus] = React.useState<"idle" | "copied" | "failed">("idle");
  const [revokeTarget, setRevokeTarget] = React.useState<ResourceShareSummary | null>(null);

  const createShare = () => {
    setErrorMessage(null);
    startTransition(async () => {
      try {
        const result = await createResourceShareAction({
          resourceId,
          expiresInDays: shareExpiryDaysFromOption(expiryOption),
        });
        const data = result.data;
        if (!result.ok || !data) {
          setErrorMessage(result.error ?? "Could not create a share link. Try again.");
          return;
        }

        setCreatedLink({
          shareId: data.id,
          url: `${window.location.origin}${data.sharePath}`,
          expiresAt: data.expiresAt,
        });
        setCopyStatus("idle");
        setShares((current) => [
          {
            id: data.id,
            resourceId,
            expiresAt: data.expiresAt,
            revokedAt: null,
            createdAt: data.createdAt,
          },
          ...current,
        ]);
        router.refresh();
      } catch {
        setErrorMessage("Could not create a share link. Check your connection and try again.");
      }
    });
  };

  const copyLink = async () => {
    if (!createdLink) return;
    try {
      if (!navigator.clipboard?.writeText) throw new Error("Clipboard unavailable.");
      await navigator.clipboard.writeText(createdLink.url);
      setCopyStatus("copied");
    } catch {
      setCopyStatus("failed");
    }
  };

  const confirmRevoke = () => {
    const target = revokeTarget;
    if (!target) return;
    setErrorMessage(null);
    startTransition(async () => {
      try {
        const result = await revokeResourceShareAction({ id: target.id });
        if (!result.ok) {
          setRevokeTarget(null);
          setErrorMessage(result.error ?? "Could not revoke the share link. Try again.");
          return;
        }
        const revokedAt = new Date().toISOString();
        setShares((current) =>
          current.map((share) => (share.id === target.id ? { ...share, revokedAt } : share)),
        );
        setCreatedLink((current) => (current?.shareId === target.id ? null : current));
        setRevokeTarget(null);
        router.refresh();
      } catch {
        setRevokeTarget(null);
        setErrorMessage("Could not revoke the share link. Check your connection and try again.");
      }
    });
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Share2 className="text-muted-foreground size-4" aria-hidden />
          Share this resource
        </CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-5">
        <p className="text-muted-foreground text-sm leading-relaxed">
          Sharing is off by default. A share link is read-only and shows only this resource&apos;s
          title, original URL, description and type. Your notes, highlights, collections, tags,
          other resources and account details stay private.
        </p>

        <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <div className="flex w-full max-w-xs flex-col gap-1.5">
            <label htmlFor="share-expiry" className="text-sm font-medium">
              Link expiry
            </label>
            <Select
              id="share-expiry"
              value={expiryOption}
              onChange={(event) => setExpiryOption(event.target.value)}
              disabled={pending}
            >
              {SHARE_EXPIRY_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </Select>
          </div>
          <Button type="button" onClick={createShare} disabled={pending} className="w-fit">
            {pending ? <Loader2 className="animate-spin" aria-hidden /> : <Share2 aria-hidden />}
            Create share link
          </Button>
        </div>

        {errorMessage && (
          <p
            role="alert"
            className="border-destructive/30 bg-destructive/8 text-destructive rounded-lg border px-3 py-2 text-sm leading-relaxed"
          >
            {errorMessage}
          </p>
        )}

        {createdLink && (
          <div className="border-border bg-muted/40 flex flex-col gap-2 rounded-xl border p-3">
            <label htmlFor="created-share-link" className="text-sm font-medium">
              Share link (shown once — copy it now)
            </label>
            <div className="flex flex-col gap-2 sm:flex-row">
              <Input
                id="created-share-link"
                readOnly
                value={createdLink.url}
                onFocus={(event) => event.currentTarget.select()}
                className="font-mono text-xs"
              />
              <Button
                type="button"
                variant="outline"
                onClick={copyLink}
                className="shrink-0"
                aria-label="Copy share link"
              >
                {copyStatus === "copied" ? <Check aria-hidden /> : <Copy aria-hidden />}
                {copyStatus === "copied" ? "Copied" : "Copy link"}
              </Button>
            </div>
            <p
              role="status"
              aria-live="polite"
              className="text-muted-foreground text-xs leading-relaxed"
            >
              {copyStatus === "copied"
                ? "Link copied to clipboard."
                : copyStatus === "failed"
                  ? "Could not copy automatically. Select the link above and copy it manually."
                  : createdLink.expiresAt
                    ? `Anyone with this link can view the resource until ${formatDate(createdLink.expiresAt)} or until you revoke it.`
                    : "Anyone with this link can view the resource until you revoke it."}
            </p>
            <p className="text-muted-foreground text-xs leading-relaxed">
              For your privacy, only a hash of the link token is stored. The full link cannot be
              shown again after you leave this page.
            </p>
          </div>
        )}

        <div className="border-border flex flex-col gap-3 border-t pt-4">
          <h3 className="text-sm font-semibold">Existing share links</h3>
          {shares.length === 0 ? (
            <p className="text-muted-foreground text-sm">
              No share links yet. This resource is private.
            </p>
          ) : (
            <ul className="flex flex-col gap-2.5">
              {shares.map((share) => {
                const isActive = getShareStatus(share) === "active";
                return (
                  <li
                    key={share.id}
                    className="border-border bg-background/60 flex flex-col gap-2 rounded-xl border p-3 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <ShareStatusBadge expiresAt={share.expiresAt} revokedAt={share.revokedAt} />
                      <span className="text-muted-foreground">
                        Created {formatDate(share.createdAt)}
                      </span>
                      <span className="text-muted-foreground" aria-hidden>
                        ·
                      </span>
                      <span className="text-muted-foreground">
                        {share.expiresAt ? `Expires ${formatDate(share.expiresAt)}` : "No expiry"}
                      </span>
                      {share.revokedAt && (
                        <>
                          <span className="text-muted-foreground" aria-hidden>
                            ·
                          </span>
                          <span className="text-muted-foreground">
                            Revoked {formatDate(share.revokedAt)}
                          </span>
                        </>
                      )}
                    </div>
                    {isActive && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={pending}
                        onClick={() => setRevokeTarget(share)}
                        aria-label={`Revoke share link created ${formatDate(share.createdAt)}`}
                        className="text-destructive hover:text-destructive w-fit"
                      >
                        Revoke
                      </Button>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </CardContent>

      <ConfirmDialog
        open={Boolean(revokeTarget)}
        onOpenChange={(open) => {
          if (!open) setRevokeTarget(null);
        }}
        title="Revoke this share link?"
        description="Anyone with this link will lose access immediately. The resource stays in your library and other share links are not affected."
        confirmLabel="Revoke link"
        destructive
        pending={pending}
        onConfirm={confirmRevoke}
      />
    </Card>
  );
}
