import { Badge } from "@/components/ui/badge";
import { getShareStatus } from "@/features/sharing/share-core";
import type { ResourceShareSummary } from "@/features/sharing/types";

const STATUS_META = {
  active: { label: "Active", variant: "success" as const },
  expired: { label: "Expired", variant: "warning" as const },
  revoked: { label: "Revoked", variant: "outline" as const },
};

export function ShareStatusBadge({
  expiresAt,
  revokedAt,
}: Pick<ResourceShareSummary, "expiresAt" | "revokedAt">) {
  const status = getShareStatus({ expiresAt, revokedAt });
  const meta = STATUS_META[status];
  return <Badge variant={meta.variant}>{meta.label}</Badge>;
}
