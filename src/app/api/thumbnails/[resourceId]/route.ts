import { createClient } from "@/lib/supabase/server";
import { handlePrivateThumbnailRequest } from "@/lib/thumbnails/thumbnail-delivery-core";
import { downloadPrivateThumbnail } from "@/lib/thumbnails/thumbnail-job-client";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Authenticated delivery endpoint for private cached resource thumbnails.
 *
 * Never accepts arbitrary Storage paths or URLs from the client. Authentication,
 * RLS ownership verification and ETag checks run before returning 200 or 304.
 */
export async function GET(
  request: Request,
  context: { params: Promise<{ resourceId: string }> },
): Promise<Response> {
  const { resourceId } = await context.params;
  let supabase: Awaited<ReturnType<typeof createClient>> | null = null;
  try {
    supabase = await createClient();
  } catch {
    return new Response(null, {
      status: 503,
      headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
    });
  }

  const client = supabase;
  const ifNoneMatch = request.headers.get("if-none-match");

  return handlePrivateThumbnailRequest(decodeURIComponent(resourceId), ifNoneMatch, {
    async getAuthenticatedUserId() {
      try {
        const { data, error } = await client.auth.getClaims();
        if (error || !data?.claims?.sub) return null;
        return data.claims.sub;
      } catch {
        return null;
      }
    },

    async getOwnedThumbnailHash(userId, id) {
      const { data, error } = await client
        .from("resources")
        .select("thumbnail_hash")
        .eq("id", id)
        .eq("user_id", userId)
        .maybeSingle();
      if (error || !data) return null;
      const hash = (data as { thumbnail_hash?: string | null }).thumbnail_hash;
      return typeof hash === "string" ? hash : null;
    },

    async downloadObject(userId, hash) {
      try {
        return await downloadPrivateThumbnail(userId, hash);
      } catch {
        return null;
      }
    },
  });
}
