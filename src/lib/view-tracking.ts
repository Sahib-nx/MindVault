import "server-only";

import { createClient } from "@/lib/supabase/server";

/**
 * Records a genuine resource-detail view.
 *
 * The database helper owns the ownership check (auth.uid()) and throttles
 * repeated updates to one per 30 minutes. Failures are ignored on purpose: view
 * tracking must never break a page or pretend history exists.
 */
export async function markResourceViewed(resourceId: string): Promise<boolean> {
  if (typeof resourceId !== "string" || !resourceId) return false;
  try {
    const supabase = await createClient();
    const { error } = await supabase.rpc("mark_resource_viewed", {
      p_resource_id: resourceId,
    });
    return !error;
  } catch {
    return false;
  }
}
