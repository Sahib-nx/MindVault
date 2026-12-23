"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { redirect } from "next/navigation";

import { safeNextPath } from "@/lib/auth/paths";
import { SupabaseConfigError } from "@/lib/supabase/config";
import { createClient } from "@/lib/supabase/server";
import {
  forgotPasswordSchema,
  loginSchema,
  profileSchema,
  resetPasswordSchema,
  signupSchema,
  type ForgotPasswordInput,
  type LoginInput,
  type ProfileInput,
  type ResetPasswordInput,
  type SignupInput,
} from "@/features/auth/schemas";

export type AuthActionResult =
  { ok: true; message?: string; needsEmailConfirmation?: boolean } | { ok: false; error: string };

const CONFIG_ERROR_MESSAGE =
  "Authentication is not set up yet. Add the Supabase keys to .env.local, then try again.";
const GENERIC_ERROR_MESSAGE = "Something went wrong. Try again.";

/**
 * Converts Supabase Auth errors into short, safe messages.
 * Raw provider or database details are never returned to the browser.
 */
function mapAuthError(message: string, status?: number): string {
  const text = message.toLowerCase();

  if (status === 429 || text.includes("rate limit") || text.includes("too many")) {
    return "Too many attempts. Wait a minute and try again.";
  }
  if (text.includes("invalid login credentials")) {
    return "Email or password is not correct.";
  }
  if (text.includes("email not confirmed")) {
    return "Confirm your email address first. Check your inbox for the link.";
  }
  if (text.includes("already registered") || text.includes("already been registered")) {
    return "An account with this email already exists. Sign in instead.";
  }
  if (text.includes("weak password") || text.includes("password should be")) {
    return "Use a stronger password with at least 8 characters.";
  }
  if (text.includes("should be different") || text.includes("same password")) {
    return "Choose a new password that is different from the old one.";
  }
  if (text.includes("invalid email") || text.includes("unable to validate email")) {
    return "Enter a valid email address.";
  }
  if (text.includes("expired") || text.includes("invalid token") || text.includes("otp")) {
    return "This link is invalid or has expired. Request a new one.";
  }
  if (text.includes("failed to fetch") || text.includes("network")) {
    return "Could not reach the authentication service. Check your connection and try again.";
  }
  return GENERIC_ERROR_MESSAGE;
}

function describeUnexpectedError(error: unknown): string {
  if (error instanceof SupabaseConfigError) return CONFIG_ERROR_MESSAGE;
  return GENERIC_ERROR_MESSAGE;
}

/** Origin of the current request, used for auth email redirect links. */
async function getRequestOrigin(): Promise<string> {
  const headerList = await headers();
  const origin = headerList.get("origin");
  if (origin) return origin;
  return "http://localhost:3000";
}

/** Email + password sign in. On success, redirects to the safe `next` path. */
export async function signInAction(input: LoginInput, next?: string): Promise<AuthActionResult> {
  const parsed = loginSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Check the form and try again." };

  let supabase;
  try {
    supabase = await createClient();
  } catch (error) {
    return { ok: false, error: describeUnexpectedError(error) };
  }

  const { error } = await supabase.auth.signInWithPassword({
    email: parsed.data.email,
    password: parsed.data.password,
  });

  if (error) {
    return { ok: false, error: mapAuthError(error.message, error.status) };
  }

  revalidatePath("/", "layout");
  redirect(safeNextPath(next));
}

/**
 * Email + password registration. The display name is stored in user metadata;
 * a database trigger copies it into the new profile row.
 */
export async function signUpAction(input: SignupInput, next?: string): Promise<AuthActionResult> {
  const parsed = signupSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Check the form and try again." };

  let supabase;
  let origin: string;
  try {
    supabase = await createClient();
    origin = await getRequestOrigin();
  } catch (error) {
    return { ok: false, error: describeUnexpectedError(error) };
  }

  const { data, error } = await supabase.auth.signUp({
    email: parsed.data.email,
    password: parsed.data.password,
    options: {
      emailRedirectTo: `${origin}/auth/callback?next=/`,
      data: { display_name: parsed.data.displayName },
    },
  });

  if (error) {
    return { ok: false, error: mapAuthError(error.message, error.status) };
  }

  // Supabase hides existing accounts by returning a user with no identities.
  if (data.user && data.user.identities && data.user.identities.length === 0) {
    return { ok: false, error: "An account with this email already exists. Sign in instead." };
  }

  if (data.session) {
    revalidatePath("/", "layout");
    redirect(safeNextPath(next));
  }

  return {
    ok: true,
    needsEmailConfirmation: true,
    message: "Check your email for a confirmation link. After you confirm, you can sign in.",
  };
}

/** Sends a password reset email. The response is always generic. */
export async function requestPasswordResetAction(
  input: ForgotPasswordInput,
): Promise<AuthActionResult> {
  const parsed = forgotPasswordSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Enter a valid email address." };

  let supabase;
  let origin: string;
  try {
    supabase = await createClient();
    origin = await getRequestOrigin();
  } catch (error) {
    return { ok: false, error: describeUnexpectedError(error) };
  }

  const { error } = await supabase.auth.resetPasswordForEmail(parsed.data.email, {
    redirectTo: `${origin}/auth/callback?next=/reset-password`,
  });

  if (error) {
    if (error.status === 429) {
      return { ok: false, error: "Too many requests. Wait a minute and try again." };
    }
    // Do not reveal whether an account exists for this email.
  }

  return {
    ok: true,
    message: "If an account exists for that email, a password reset link is on its way.",
  };
}

/**
 * Sets a new password for the user in the current recovery session.
 * Requires a verified session created by the reset link.
 */
export async function updatePasswordAction(input: ResetPasswordInput): Promise<AuthActionResult> {
  const parsed = resetPasswordSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Check the form and try again." };

  let supabase;
  try {
    supabase = await createClient();
  } catch (error) {
    return { ok: false, error: describeUnexpectedError(error) };
  }

  const { data, error } = await supabase.auth.getClaims();
  if (error || !data?.claims?.sub) {
    return {
      ok: false,
      error: "Your reset link is invalid or has expired. Request a new link and try again.",
    };
  }

  const { error: updateError } = await supabase.auth.updateUser({
    password: parsed.data.password,
  });

  if (updateError) {
    return { ok: false, error: mapAuthError(updateError.message, updateError.status) };
  }

  revalidatePath("/", "layout");
  redirect("/");
}

/**
 * Updates the signed-in user's display name. The user id always comes from
 * the verified session, never from the browser.
 */
export async function updateProfileAction(input: ProfileInput): Promise<AuthActionResult> {
  const parsed = profileSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Check the form and try again." };
  }

  let supabase;
  try {
    supabase = await createClient();
  } catch (error) {
    return { ok: false, error: describeUnexpectedError(error) };
  }

  const { data, error } = await supabase.auth.getClaims();
  const userId = data?.claims?.sub;
  if (error || !userId) {
    return { ok: false, error: "Your session has ended. Sign in again and retry." };
  }

  const { error: updateError } = await supabase
    .from("profiles")
    .update({ display_name: parsed.data.displayName })
    .eq("id", userId);

  if (updateError) {
    return { ok: false, error: "Could not save your profile. Try again." };
  }

  revalidatePath("/", "layout");
  return { ok: true, message: "Profile saved." };
}

/** Signs the user out and clears the session cookies. */
export async function signOutAction(): Promise<void> {
  try {
    const supabase = await createClient();
    await supabase.auth.signOut();
  } catch {
    // Even if the provider is unreachable or not configured, send the user to
    // the sign-in page instead of trapping them in the app shell.
  }
  revalidatePath("/", "layout");
  redirect("/login");
}
