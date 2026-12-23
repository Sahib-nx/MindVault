"use server";

import { getRelatedResources, type Recommendation } from "@/features/recommendations/queries";
import { loadRelatedResourcesInputSchema } from "@/features/rediscover/schemas";
import { createClient } from "@/lib/supabase/server";

export interface RelatedResourcesActionData {
  items: Recommendation[];
  storageReady: boolean;
  usedEmbeddings: boolean;
}

export interface RelatedResourcesActionResult {
  ok: boolean;
  data?: RelatedResourcesActionData;
  error?: string;
  code?: "auth" | "invalid" | "database_error";
}

const SESSION_ERROR = "Your session has ended. Sign in again and retry.";

async function hasSession(): Promise<boolean> {
  try {
    const supabase = await createClient();
    const { data, error } = await supabase.auth.getClaims();
    return !error && Boolean(data?.claims?.sub);
  } catch {
    return false;
  }
}

/**
 * Loads bounded related resources for one owned resource on demand. It reuses
 * the existing server query, makes no AI provider call and never exposes
 * credential material.
 */
export async function loadRelatedResourcesAction(input: {
  resourceId: string;
  limit?: number;
}): Promise<RelatedResourcesActionResult> {
  const parsed = loadRelatedResourcesInputSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      code: "invalid",
      error: parsed.error.issues[0]?.message ?? "Invalid resource id.",
    };
  }
  if (!(await hasSession())) {
    return { ok: false, code: "auth", error: SESSION_ERROR };
  }

  try {
    const result = await getRelatedResources(parsed.data.resourceId, parsed.data.limit ?? 4);
    return { ok: true, data: result };
  } catch {
    return {
      ok: false,
      code: "database_error",
      error: "Could not load related resources. Try again.",
    };
  }
}
