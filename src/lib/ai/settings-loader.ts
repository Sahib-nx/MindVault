import "server-only";

import { cache } from "react";

import { listCredentialMetadataForUser } from "@/lib/ai/credential-service";
import { isMissingStorageError, type CredentialMetadataRow } from "@/lib/ai/credential-vault";
import { createClient } from "@/lib/supabase/server";

export interface UserSettingsAndCredentials {
  preferredProvider: unknown;
  preferredModel: unknown;
  credentials: CredentialMetadataRow[];
  storageReady: boolean;
}

/**
 * Request-scoped parallel loader for `user_settings` and credential presence
 * metadata. Prevents `/ask` and `/settings` from querying both tables twice
 * when loading AI and embedding summaries in the same render.
 *
 * Never returns decrypted API keys and never caches across users or requests.
 */
export const loadUserSettingsAndCredentials = cache(
  async (userId: string): Promise<UserSettingsAndCredentials> => {
    const loadCredentials = async (): Promise<{
      storageReady: boolean;
      credentials: CredentialMetadataRow[];
    }> => {
      try {
        const result = await listCredentialMetadataForUser(userId);
        return { storageReady: result.storageReady, credentials: result.credentials };
      } catch {
        return { storageReady: false, credentials: [] };
      }
    };

    const loadSettings = async (): Promise<{
      preferredProvider: unknown;
      preferredModel: unknown;
    }> => {
      try {
        const supabase = await createClient();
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
          return {
            preferredProvider: row.preferred_ai_provider ?? null,
            preferredModel: row.preferred_ai_model ?? null,
          };
        }

        if (
          error &&
          isMissingStorageError(error as { code?: string | null; message?: string | null })
        ) {
          const fallback = await supabase
            .from("user_settings")
            .select("preferred_ai_provider")
            .eq("user_id", userId)
            .maybeSingle();
          if (!fallback.error && fallback.data) {
            return {
              preferredProvider:
                (fallback.data as { preferred_ai_provider?: unknown }).preferred_ai_provider ??
                null,
              preferredModel: null,
            };
          }
        }
      } catch {
        // Preferences are optional display state; fall back to no active provider.
      }
      return { preferredProvider: null, preferredModel: null };
    };

    const [credentialResult, settingsResult] = await Promise.all([
      loadCredentials(),
      loadSettings(),
    ]);

    return {
      preferredProvider: settingsResult.preferredProvider,
      preferredModel: settingsResult.preferredModel,
      credentials: credentialResult.credentials,
      storageReady: credentialResult.storageReady,
    };
  },
);
