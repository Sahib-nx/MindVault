import "server-only";

import { isEncryptionKeyConfigured } from "@/lib/ai/encryption";
import { loadUserSettingsAndCredentials } from "@/lib/ai/settings-loader";
import { buildAISettingsSummary } from "@/lib/ai/settings-summary";
import type { AISettingsSummary } from "@/lib/ai/types";
import type { createClient } from "@/lib/supabase/server";

type Supabase = Awaited<ReturnType<typeof createClient>>;

/**
 * Loads the safe AI provider summary for Settings and Ask.
 *
 * Uses the request-scoped `loadUserSettingsAndCredentials` helper so `/ask`
 * and `/settings` fetch `user_settings` and credential presence metadata only
 * once per render pass, in parallel.
 */
export async function loadAISettingsSummary(
  userId: string,
  _existingClient?: Supabase,
): Promise<AISettingsSummary> {
  void _existingClient;
  const [encryptionConfigured, shared] = await Promise.all([
    Promise.resolve(isEncryptionKeyConfigured()),
    loadUserSettingsAndCredentials(userId),
  ]);

  return buildAISettingsSummary({
    credentials: shared.credentials,
    preferredProvider: shared.preferredProvider,
    preferredModel: shared.preferredModel,
    encryptionConfigured,
    storageReady: shared.storageReady,
  });
}
