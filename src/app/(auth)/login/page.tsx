import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { LoginForm } from "@/features/auth/login-form";
import { safeNextPath } from "@/lib/auth/paths";
import { getCurrentUser } from "@/lib/auth/server";
import { isSupabaseConfigured } from "@/lib/supabase/config";

export const metadata: Metadata = {
  title: "Sign in",
};

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; error?: string; reset?: string }>;
}) {
  const params = await searchParams;
  const next = safeNextPath(params.next);

  if (isSupabaseConfigured()) {
    const user = await getCurrentUser();
    if (user) redirect(next);
  }

  return (
    <LoginForm
      next={next}
      linkError={params.error === "link"}
      resetSuccess={params.reset === "1"}
    />
  );
}
