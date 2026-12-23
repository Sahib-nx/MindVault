import "server-only";

import { listCredentialMetadataForUser } from "@/lib/ai/credential-service";
import { isMissingStorageError, type CredentialMetadataRow } from "@/lib/ai/credential-vault";
import { isEncryptionKeyConfigured } from "@/lib/ai/encryption";
import { buildAISettingsSummary } from "@/lib/ai/settings-summary";
import type { AISettingsSummary } from "@/lib/ai/types";
import { createClient } from "@/lib/supabase/server";

type Supabase = Awaited<ReturnType<typeof createClient>>;

/**
 * Loads the safe AI provider summary for Settings.
 *
 * - Credential metadata comes from the server-only vault filtered by the
 *   verified user id.
 * - Preferred provider/model come from the user's own user_settings row through
 *   the normal RLS-scoped client.
 * - Missing Phase 4 migration objects never crash the page; they set
 *   storageReady=false so the UI can show a setup notice.
 */
export async function loadAISettingsSummary(
  userId: string,
  existingClient?: Supabase,
): Promise<AISettingsSummary> {
  const encryptionConfigured = isEncryptionKeyConfigured();

  let storageReady = false;
  let credentials: CredentialMetadataRow[] = [];
  try {
    const result = await listCredentialMetadataForUser(userId);
    storageReady = result.storageReady;
    credentials = result.credentials;
  } catch {
    storageReady = false;
    credentials = [];
  }

  let preferredProvider: unknown = null;
  let preferredModel: unknown = null;

  try {
    const supabase = existingClient ?? (await createClient());
    const { data, error } = await supabase
      .from("user_settings")
      .select("preferred_ai_provider, preferred_ai_model")
      .eq("user_id", userId)
      .maybeSingle();

    if (!error && data) {
      const row = data as {
        preferred_ai_provider?: unknown;
        preferred_ai_model?: unknown;
      };
      preferredProvider = row.preferred_ai_provider ?? null;
      preferredModel = row.preferred_ai_model ?? null;
    } else if (
      error &&
      isMissingStorageError(error as { code?: string | null; message?: string | null })
    ) {
      const fallback = await supabase
        .from("user_settings")
        .select("preferred_ai_provider")
        .eq("user_id", userId)
        .maybeSingle();
      if (!fallback.error && fallback.data) {
        const row = fallback.data as { preferred_ai_provider?: unknown };
        preferredProvider = row.preferred_ai_provider ?? null;
      }
    }
  } catch {
    // Preferences are optional display state; fall back to no active provider.
  }

  return buildAISettingsSummary({
    credentials,
    preferredProvider,
    preferredModel,
    encryptionConfigured,
    storageReady,
  });
}
