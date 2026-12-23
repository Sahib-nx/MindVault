/**
 * Route access classification for the Next.js proxy. Kept free of Next/Supabase
 * imports so unit tests can verify the public allowlist directly.
 */

/** Routes for signed-out visitors. Everything else needs a session. */
export const AUTH_PAGES: readonly string[] = ["/login", "/signup", "/forgot-password"];

/** Public PWA assets and the offline fallback page. */
export const PUBLIC_PWA_PATHS = ["/offline", "/manifest.webmanifest", "/sw.js"] as const;

/** Routes that never need a Supabase session or cookie refresh. */
export function isSessionFreePath(pathname: string): boolean {
  return (
    PUBLIC_PWA_PATHS.includes(pathname as (typeof PUBLIC_PWA_PATHS)[number]) ||
    pathname.startsWith("/share/") ||
    pathname === "/api/internal/thumbnails/run" ||
    pathname === "/api/internal/ai-jobs/run"
  );
}

export function isPublicPath(pathname: string): boolean {
  return (
    AUTH_PAGES.includes(pathname) ||
    pathname === "/reset-password" ||
    pathname.startsWith("/auth/") ||
    isSessionFreePath(pathname)
  );
}
