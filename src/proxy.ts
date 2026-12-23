import type { NextRequest } from "next/server";

import { updateSession } from "@/lib/supabase/proxy";

/**
 * Next.js 16 proxy (the former middleware). Refreshes Supabase auth sessions
 * and protects application routes.
 */
export async function proxy(request: NextRequest) {
  return await updateSession(request);
}

export const config = {
  matcher: [
    /*
     * Match all request paths except static files:
     * - _next/static, _next/image, favicon.ico
     * - local images in /thumbnails and common image extensions
     */
    "/((?!_next/static|_next/image|favicon.ico|thumbnails/|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)",
  ],
};
