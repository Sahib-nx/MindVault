"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Loader2, Share2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { revokeResourceShareAction } from "@/features/sharing/actions";
import { getShareStatus } from "@/features/sharing/share-core";
import { ShareStatusBadge } from "@/features/sharing/share-status-badge";
import type { SharedLinkListItem } from "@/features/sharing/types";
import { formatDate } from "@/lib/utils";

export function SharedLinksManager({ initialShares }: { initialShares: SharedLinkListItem[] }) {
  const router = useRouter();
  const [shares, setShares] = React.useState<SharedLinkListItem[]>(initialShares);
  const [pending, startTransition] = React.useTransition();
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);
  const [revokeTarget, setRevokeTarget] = React.useState<SharedLinkListItem | null>(null);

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
        setRevokeTarget(null);
        router.refresh();
      } catch {
        setRevokeTarget(null);
        setErrorMessage("Could not revoke the share link. Check your connection and try again.");
      }
    });
  };

  if (shares.length === 0) {
    return (
      <EmptyState
        icon={<Share2 />}
        title="No shared links"
        description="Resources stay private by default. Open a resource in your library and use Share to create a read-only link."
        action={
          <Button asChild>
            <Link href="/resources">Browse resources</Link>
          </Button>
        }
      />
    );
  }

  return (
    <div className="flex flex-col gap-4">
      {errorMessage && (
        <p
          role="alert"
          className="border-destructive/30 bg-destructive/8 text-destructive rounded-lg border px-3 py-2 text-sm leading-relaxed"
        >
          {errorMessage}
        </p>
      )}

      <ul className="flex flex-col gap-3" aria-label="Shared links">
        {shares.map((share) => {
          const isActive = getShareStatus(share) === "active";
          return (
            <li key={share.id}>
              <Card>
                <CardContent className="flex flex-col gap-3 pt-5 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex min-w-0 flex-col gap-1.5">
                    <Link
                      href={`/resources/${share.resourceId}`}
                      className="focus-visible:ring-ring truncate text-sm font-semibold outline-none hover:underline focus-visible:ring-2"
                    >
                      {share.resourceTitle}
                    </Link>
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
                  </div>
                  {isActive && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={pending}
                      onClick={() => setRevokeTarget(share)}
                      aria-label={`Revoke share link for ${share.resourceTitle}`}
                      className="text-destructive hover:text-destructive w-fit shrink-0"
                    >
                      {pending ? <Loader2 className="animate-spin" aria-hidden /> : null}
                      Revoke
                    </Button>
                  )}
                </CardContent>
              </Card>
            </li>
          );
        })}
      </ul>

      <ConfirmDialog
        open={Boolean(revokeTarget)}
        onOpenChange={(open) => {
          if (!open) setRevokeTarget(null);
        }}
        title="Revoke this share link?"
        description={
          revokeTarget
            ? `Anyone with the link for "${revokeTarget.resourceTitle}" will lose access immediately. The resource stays in your library.`
            : "Anyone with this link will lose access immediately."
        }
        confirmLabel="Revoke link"
        destructive
        pending={pending}
        onConfirm={confirmRevoke}
      />
    </div>
  );
}
