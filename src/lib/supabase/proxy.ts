import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

import { isSupabaseConfigured, getSupabasePublicConfig } from "@/lib/supabase/config";
import { AUTH_PAGES, isPublicPath, isSessionFreePath } from "@/lib/supabase/public-routes";

/**
 * Refreshes the Supabase session on every request and enforces route access.
 * Runs in the Next.js proxy (the Next 16 name for middleware).
 */
export async function updateSession(request: NextRequest) {
  const { pathname, search } = request.nextUrl;

  // Public PWA assets, the offline fallback and shared read-only links never
  // need a session or cookie refresh, so they work with or without Supabase.
  if (isSessionFreePath(pathname)) {
    return NextResponse.next({ request });
  }

  // Without configuration the app shows a setup message; do not block requests.
  if (!isSupabaseConfigured()) {
    return NextResponse.next({ request });
  }

  let { url, publishableKey } = { url: "", publishableKey: "" };
  try {
    ({ url, publishableKey } = getSupabasePublicConfig());
  } catch {
    return NextResponse.next({ request });
  }

  let supabaseResponse = NextResponse.next({ request });

  const supabase = createServerClient(url, publishableKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet, headers) {
        cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
        supabaseResponse = NextResponse.next({ request });
        cookiesToSet.forEach(({ name, value, options }) =>
          supabaseResponse.cookies.set(name, value, options),
        );
        Object.entries(headers).forEach(([key, value]) => supabaseResponse.headers.set(key, value));
      },
    },
  });

  // Do not run code between createServerClient and getClaims().
  // getClaims() verifies the token signature and refreshes it when needed.
  let isSignedIn = false;
  try {
    const { data, error } = await supabase.auth.getClaims();
    isSignedIn = !error && Boolean(data?.claims?.sub);
  } catch {
    isSignedIn = false;
  }

  if (!isSignedIn && !isPublicPath(pathname)) {
    const redirectUrl = request.nextUrl.clone();
    redirectUrl.pathname = "/login";
    redirectUrl.search = "";
    if (pathname !== "/") {
      redirectUrl.searchParams.set("next", `${pathname}${search}`);
    }
    const redirectResponse = NextResponse.redirect(redirectUrl);
    supabaseResponse.cookies.getAll().forEach((cookie) => redirectResponse.cookies.set(cookie));
    return redirectResponse;
  }

  if (isSignedIn && AUTH_PAGES.includes(pathname)) {
    const redirectUrl = request.nextUrl.clone();
    redirectUrl.pathname = "/";
    redirectUrl.search = "";
    const redirectResponse = NextResponse.redirect(redirectUrl);
    supabaseResponse.cookies.getAll().forEach((cookie) => redirectResponse.cookies.set(cookie));
    return redirectResponse;
  }

  return supabaseResponse;
}
