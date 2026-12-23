"use server";

import { revalidatePath } from "next/cache";

import { createClient } from "@/lib/supabase/server";
import { GENERIC_ACTION_ERROR, SESSION_ERROR, mapDbError } from "@/features/library/errors";
import type { ActionResult } from "@/features/library/types";
import { createShareInputSchema, revokeShareInputSchema } from "@/features/sharing/schemas";
import { buildSharePath, computeShareExpiry } from "@/features/sharing/share-core";
import { generateShareToken } from "@/features/sharing/token";
import {
  SHARING_NOT_READY_ERROR,
  isMissingSharingStorageError,
} from "@/features/sharing/share-errors";
import type { CreatedShareResult } from "@/features/sharing/types";

type Supabase = Awaited<ReturnType<typeof createClient>>;

interface AuthContext {
  supabase: Supabase;
  userId: string;
}

async function getAuthContext(): Promise<AuthContext | null> {
  try {
    const supabase = await createClient();
    const { data, error } = await supabase.auth.getClaims();
    const userId = data?.claims?.sub;
    if (error || !userId) return null;
    return { supabase, userId };
  } catch {
    return null;
  }
}

function authError<T>(): ActionResult<T> {
  return { ok: false, code: "auth", error: SESSION_ERROR };
}

function mapShareDbError(
  error: { code?: string | null; message?: string | null } | null | undefined,
) {
  if (isMissingSharingStorageError(error)) return SHARING_NOT_READY_ERROR;
  return mapDbError(error);
}

/**
 * Creates one read-only share link for a single resource owned by the
 * verified session user. The raw token is returned once for the share URL;
 * only its SHA-256 hash is stored. The resource itself is never modified.
 */
export async function createResourceShareAction(
  input: unknown,
): Promise<ActionResult<CreatedShareResult>> {
  const parsed = createShareInputSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      code: "invalid",
      error: parsed.error.issues[0]?.message ?? "Check the share settings and try again.",
    };
  }

  const auth = await getAuthContext();
  if (!auth) return authError();
  const { supabase, userId } = auth;

  const { data: resource, error: resourceError } = await supabase
    .from("resources")
    .select("id")
    .eq("id", parsed.data.resourceId)
    .eq("user_id", userId)
    .maybeSingle();

  if (resourceError) {
    return { ok: false, error: mapShareDbError(resourceError) };
  }
  if (!resource) {
    return {
      ok: false,
      code: "not_found",
      error: "That resource was not found in your library.",
    };
  }

  const { token, tokenHash } = generateShareToken();
  const expiresAt = computeShareExpiry(parsed.data.expiresInDays);

  const { data: inserted, error: insertError } = await supabase
    .from("resource_shares")
    .insert({
      user_id: userId,
      resource_id: parsed.data.resourceId,
      token_hash: tokenHash,
      expires_at: expiresAt,
    })
    .select("id, expires_at, created_at")
    .single();

  if (insertError || !inserted) {
    return {
      ok: false,
      error: insertError ? mapShareDbError(insertError) : GENERIC_ACTION_ERROR,
    };
  }

  const row = inserted as { id: string; expires_at: string | null; created_at: string };
  revalidatePath("/shares");
  revalidatePath(`/resources/${parsed.data.resourceId}`);

  return {
    ok: true,
    data: {
      id: row.id,
      sharePath: buildSharePath(token),
      expiresAt: row.expires_at,
      createdAt: row.created_at,
    },
  };
}

/**
 * Revokes one share owned by the verified session user. The token becomes
 * invalid immediately; the resource and the share audit row are kept.
 */
export async function revokeResourceShareAction(input: unknown): Promise<ActionResult<null>> {
  const parsed = revokeShareInputSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      code: "invalid",
      error: parsed.error.issues[0]?.message ?? "Invalid share link.",
    };
  }

  const auth = await getAuthContext();
  if (!auth) return authError();
  const { supabase, userId } = auth;

  const { data: updated, error: updateError } = await supabase
    .from("resource_shares")
    .update({ revoked_at: new Date().toISOString() })
    .eq("id", parsed.data.id)
    .eq("user_id", userId)
    .is("revoked_at", null)
    .select("id, resource_id, revoked_at")
    .maybeSingle();

  if (updateError) {
    return { ok: false, error: mapShareDbError(updateError) };
  }
  if (!updated) {
    return {
      ok: false,
      code: "not_found",
      error: "That shared link was not found or was already revoked.",
    };
  }

  const row = updated as { id: string; resource_id: string; revoked_at: string };
  revalidatePath("/shares");
  revalidatePath(`/resources/${row.resource_id}`);

  return { ok: true, data: null };
}
