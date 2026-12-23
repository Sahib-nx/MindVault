import Link from "next/link";
import { ExternalLink, LinkOff, Lock, ShieldCheck } from "lucide-react";

import { PlatformBadge, TypeBadge } from "@/components/shared/resource-badges";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import type { PublicSharedResource } from "@/features/sharing/types";
import { platformMeta, resourceTypeMeta } from "@/lib/resource-meta";
import { getHostname } from "@/lib/utils";

/** Public read-only card for an active shared resource. Uses only whitelisted fields. */
export function PublicShareView({ resource }: { resource: PublicSharedResource }) {
  const host = getHostname(resource.url);

  return (
    <article
      aria-labelledby="shared-resource-title"
      className="border-border bg-card text-card-foreground shadow-card flex w-full max-w-2xl flex-col gap-5 rounded-2xl border p-6 sm:p-8"
    >
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant="violet" className="gap-1.5">
          <ShieldCheck aria-hidden />
          Shared from MindVault
        </Badge>
        <TypeBadge type={resource.type} />
        {resource.platform && <PlatformBadge platform={resource.platform} />}
      </div>

      <div className="flex flex-col gap-2">
        <h1
          id="shared-resource-title"
          className="text-balance-title text-2xl leading-tight font-semibold tracking-tight break-words sm:text-[1.75rem]"
        >
          {resource.title}
        </h1>
        {host && <p className="text-muted-foreground text-sm">From {host}</p>}
      </div>

      {resource.description && (
        <p className="text-sm leading-relaxed whitespace-pre-line">{resource.description}</p>
      )}

      <dl className="divide-border border-border flex flex-col divide-y border-y text-sm">
        <div className="flex items-center justify-between gap-3 py-2.5">
          <dt className="text-muted-foreground text-xs font-medium tracking-wide uppercase">
            Type
          </dt>
          <dd>{resourceTypeMeta[resource.type].label}</dd>
        </div>
        {resource.platform && (
          <div className="flex items-center justify-between gap-3 py-2.5">
            <dt className="text-muted-foreground text-xs font-medium tracking-wide uppercase">
              Platform
            </dt>
            <dd>{platformMeta[resource.platform].label}</dd>
          </div>
        )}
        {host && (
          <div className="flex items-start justify-between gap-3 py-2.5">
            <dt className="text-muted-foreground shrink-0 text-xs font-medium tracking-wide uppercase">
              Original URL
            </dt>
            <dd className="min-w-0 text-right">
              <a
                href={resource.url}
                target="_blank"
                rel="noopener noreferrer nofollow"
                className="focus-visible:ring-ring break-all underline-offset-4 outline-none hover:underline focus-visible:ring-2"
              >
                {resource.url}
              </a>
            </dd>
          </div>
        )}
      </dl>

      <div className="flex flex-wrap gap-2">
        <Button asChild>
          <a href={resource.url} target="_blank" rel="noopener noreferrer nofollow">
            <ExternalLink aria-hidden />
            Open original resource
          </a>
        </Button>
      </div>

      <p className="text-muted-foreground flex items-start gap-2 text-xs leading-relaxed">
        <Lock className="mt-0.5 size-3.5 shrink-0" aria-hidden />
        <span>
          This is a read-only shared MindVault resource. Only its title, original URL, description
          and type are shared. The owner&apos;s private annotations, collections, tags, other
          resources and account details are not included.
        </span>
      </p>
    </article>
  );
}

/** Generic unavailable state shared by invalid, expired and revoked links. */
export function PublicShareUnavailable({
  title = "This shared link is unavailable",
  description = "It may have expired, been revoked by its owner, or the address may be incorrect. Ask the person who shared it for a new link.",
}: {
  title?: string;
  description?: string;
}) {
  return (
    <Card className="w-full max-w-lg">
      <CardHeader className="items-center text-center">
        <div className="bg-muted text-muted-foreground mb-2 flex size-12 items-center justify-center rounded-2xl">
          <LinkOff className="size-6" aria-hidden />
        </div>
        <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
      </CardHeader>
      <CardContent className="flex flex-col items-center gap-4 text-center">
        <p className="text-muted-foreground text-sm leading-relaxed">{description}</p>
        <Button asChild variant="outline">
          <Link href="/login">Go to MindVault</Link>
        </Button>
      </CardContent>
    </Card>
  );
}
